// The app Settings window's pins (T-206/T-207/T-208, DEF-001…005, §6.5):
// the acceptance's oracle — a changed default applies WITHOUT a
// restart (the save → the store's fresh-map install → the wire map,
// the store and a second consumer all carry the new value while the
// window stays mounted) — plus the defaults section's fields (scheme,
// base file, the extra files with positions), the serialized
// apply-on-change flow, the §7.10 refusal posture in the window's
// error region, the opening-read states (loading / failure / retry),
// DEF-001's reopen-sync, the close contract, and the DEF-005 hint.
// T-207 adds the live Backups/Scanning arms: the §6.5 number
// boundaries over the REAL mock IPC (the backup limit 1–200 with the
// zero ban — BKP-005 — and the scan depth 1–20), the per-field error
// independence, the typed-local-value posture (an invalid draft never
// reaches the store), and the excluded-names list's add/Enter/remove
// arms with the empty/duplicate rejections.
// T-208 adds the live Logs arms: the three §6.5 limits through the
// same machinery (the versions-per-entity limit 10–1000 — DEF-001…004,
// the log entries 1000–100000 and the log days 7–3650 — LOG-006's own
// ranges), the per-field error independence across the family, the
// no-dial posture for invalid drafts, and the log group's
// draft-composition pin (a fold during flight composes from the
// draft; the follow-up save carries only the true delta).
// T-209 adds the live Updates arms: the check-at-startup flag rides
// the ONE serialized ask (the §6.5 boolean's both directions, the
// fold-during-flight composition), and the section's openings dial
// the REAL app-level registry through a harness that renders the open
// stack (the App.vue posture) — the AC's oracle is the end-to-end
// click → the About window mounted → `update_check` called (the real
// mock IPC), with the bare "About…", "Excluded paths…" and — since
// T-439 — "Archived projects…" openings carrying no check (each
// window is self-contained over its own read).
//
// The oracles are the REAL mock backend world (every save drives the
// real `settings_set` unless the pin's arm needs a canned answer), the
// mock's stored map, the settings store on the SAME Pinia instance,
// and a probe component mounted before the change — not the
// component's internals. Vitest runs against the mock IPC backend
// (vite.config.ts's env).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h, provide } from 'vue'
import AppSettingsDialog from './AppSettingsDialog.vue'
import type { AppSettingsResult } from './AppSettingsDialog.vue'
import { useDialog, type Dialog } from '../ui/useDialog'
import { useDialogs, type Dialogs } from '../ui/useDialogs'
import { appDialogComponents, appDialogsKey, type AppDialogs } from '../ui/app-dialogs'
import { i18n } from '../../i18n'
import { ipc } from '../../ipc'
import { mockAppError } from '../../ipc/mock/errors'
import { mockState, resetMockState, setMockStartupUpdateStatus } from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'
import { DEFAULT_SETTINGS } from '../../ipc/fixtures/settings'
import type { SettingChange, SettingItem } from '../../ipc/contract'
import { useSettingsStore } from '../../stores/settings/store'

/** Any small world: the settings family does not read the fixtures. */
const PROFILE: FixtureProfile = {
  seed: 21,
  projects: 2,
  instructions: 1,
  headings: 0,
  assignments: 1,
  archivedProjects: 0,
  variantsPerInstruction: 1,
  exclusions: 0,
}

/**
 * A second consumer of the settings store (the AC's "other readers"
 * half): mounted alongside the window, it re-renders the stored
 * default scheme live — the without-restart proof needs the value to
 * reach OTHER readers with nothing remounted.
 */
const SchemeProbe = defineComponent({
  setup() {
    const store = useSettingsStore()
    return () => h('p', { class: 'scheme-probe' }, store.values?.default.scheme ?? 'none')
  },
})

const mounted: VueWrapper[] = []

/** The ONE Pinia instance per test: the window's store, the probe's
 * reads and the test's assertions must be the same instance. */
let pinia: ReturnType<typeof createPinia>

type SettingsDialog = Dialog<void, AppSettingsResult>

/**
 * The registry harness (the App.vue posture, T-209): the ONE app-level
 * owner provided for the window (the Updates section's openings dial
 * it through `useAppDialogs`), the Settings window mounted inside it,
 * and the OPEN STACK rendered below the window — App.vue's `<component
 * :is>` loop — so an opening's window mounts FOR REAL and the AC's
 * oracle is the end-to-end composition (the click → the About window
 * mounted → the check flow ran). The owner is exposed for the
 * stack-level assertions (the inert-opening pin reads it directly).
 */
const RegistryHarness = defineComponent({
  props: {
    dialog: { type: Object, required: true },
  },
  setup(harnessProps, { expose }) {
    const dialogs = useDialogs<AppDialogs>(appDialogComponents)
    provide(appDialogsKey, dialogs)
    expose({ dialogs })
    return () => [
      // The single deliberate cast (the toResult posture): the object
      // mountWindow constructs IS the window's dialog state — the
      // runtime props declaration cannot carry the generic's shape.
      h(AppSettingsDialog, { dialog: harnessProps.dialog as SettingsDialog }),
      ...dialogs.current.value.map((entry) =>
        h(entry.component, { dialog: entry.dialog, key: entry.uid }),
      ),
    ]
  },
})

/** A real click (the house idiom for dialog buttons: the native
 * activation is what drives a method="dialog" submit). */
const click = (wrapper: VueWrapper, selector: string): void => {
  const el = wrapper.find(selector).element
  if (!(el instanceof HTMLButtonElement)) throw new Error(`no button at ${selector}`)
  el.click()
}

const mountWindow = (): {
  wrapper: VueWrapper
  dialog: SettingsDialog
  dialogs: Dialogs<AppDialogs>
} => {
  const dialog = useDialog<void, AppSettingsResult>()
  dialog.show(undefined)
  const wrapper = mount(RegistryHarness, {
    props: { dialog },
    global: { plugins: [i18n, pinia] },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  // The harness exposes the registry owner it provides (the stack
  // assertions read it — the open kinds, the inert-openings pin).
  const dialogs = (wrapper.vm as unknown as { dialogs?: Dialogs<AppDialogs> }).dialogs
  if (dialogs === undefined) throw new Error('the harness did not expose the dialog owner')
  return { wrapper, dialog, dialogs }
}

const mountProbe = (): VueWrapper => {
  const wrapper = mount(SchemeProbe, { global: { plugins: [pinia] } })
  mounted.push(wrapper)
  return wrapper
}

/** The window's defaults section (the first .ps-section of the body;
 * the sections render only after the settled opening load). */
const defaultsSection = (wrapper: VueWrapper) => wrapper.get('.set-body > .ps-section')

/** The section's base-file select (the first .ps-select in DOM
 * order; the position selects carry the extra .ps-pos-select class). */
const baseFileSelect = (wrapper: VueWrapper) => defaultsSection(wrapper).get('select.ps-select')

const schemeRadio = (wrapper: VueWrapper, value: string) =>
  defaultsSection(wrapper).get(`input[name^="ps-scheme"][value="${value}"]`)

/** The §6.5 stored value of one wire key (the mock's canonical JSON
 * text — the exact string the store re-reads). */
const storedValue = (key: string): string => {
  const item = mockState().settings.find((candidate) => candidate.key === key)
  if (item === undefined) throw new Error('mock drift: the key is not in the map')
  return item.value
}

/** The live sections by body position: Defaults(0), Backups(1),
 * Scanning(2), Logs(3), Updates(4), Diagnostics(5 — the read-only
 * tail, T-210). */
const sectionAt = (wrapper: VueWrapper, index: number) => {
  const section = wrapper.findAll('.set-body > .ps-section')[index]
  if (section === undefined) throw new Error(`no section rendered at ${index}`)
  return section
}

const backupsSection = (wrapper: VueWrapper) => sectionAt(wrapper, 1)
const scanningSection = (wrapper: VueWrapper) => sectionAt(wrapper, 2)
const logsSection = (wrapper: VueWrapper) => sectionAt(wrapper, 3)
const updatesSection = (wrapper: VueWrapper) => sectionAt(wrapper, 4)

const retentionInput = (wrapper: VueWrapper) => backupsSection(wrapper).get('input.set-number')
const depthInput = (wrapper: VueWrapper) => scanningSection(wrapper).get('input.set-number')
const addRow = (wrapper: VueWrapper) => scanningSection(wrapper).get('.set-excl-add')

/** The Logs section's three number inputs, in DOM order: the
 * revisions limit, the log entries, the log days. */
const logsInputs = (wrapper: VueWrapper) => logsSection(wrapper).findAll('input.set-number')
const revisionsInput = (wrapper: VueWrapper) =>
  logsInputs(wrapper)[0] as DOMWrapper<HTMLInputElement>
const entriesInput = (wrapper: VueWrapper) => logsInputs(wrapper)[1] as DOMWrapper<HTMLInputElement>
const daysInput = (wrapper: VueWrapper) => logsInputs(wrapper)[2] as DOMWrapper<HTMLInputElement>

/** The Updates section's checkbox (the §6.5 flag) and its four link
 * buttons by catalog label (the D-311 lesson: the checked PROPERTY,
 * never the :checked pseudo). */
const updatesFlag = (wrapper: VueWrapper): DOMWrapper<HTMLInputElement> =>
  updatesSection(wrapper).get('input[type="checkbox"]') as DOMWrapper<HTMLInputElement>
const updatesButton = (wrapper: VueWrapper, label: string): HTMLButtonElement => {
  const button = updatesSection(wrapper)
    .findAll('button')
    .find((candidate) => candidate.text() === label)
  if (button === undefined) throw new Error(`no "${label}" button in the Updates section`)
  return button.element as HTMLButtonElement
}

/** The error lines currently SHOWING (the persistent regions toggle
 * the hidden attribute away — the loading-line posture). */
const visibleErrors = (scope: VueWrapper | ReturnType<typeof sectionAt>) =>
  scope.findAll('.ps-error').filter((p) => p.attributes('hidden') === undefined)

/** The About window among the open stack dialogs (by its title — the
 * confirm's h2 and the excluded window's differ). */
const aboutOf = (wrapper: VueWrapper): DOMWrapper<Element> => {
  const about = wrapper.findAll('dialog').find((node) => node.find('h2').text() === 'About')
  if (about === undefined) throw new Error('the About window is not open')
  return about
}

/** The excluded-paths window among the open stack dialogs. */
const excludedOf = (wrapper: VueWrapper): DOMWrapper<Element> => {
  const excluded = wrapper
    .findAll('dialog')
    .find((node) => node.find('h2').text() === 'Excluded paths')
  if (excluded === undefined) throw new Error('the Excluded paths window is not open')
  return excluded
}

const archivedOf = (wrapper: VueWrapper): DOMWrapper<Element> => {
  const archived = wrapper
    .findAll('dialog')
    .find((node) => node.find('h2').text() === 'Archived projects')
  if (archived === undefined) throw new Error('the Archived projects window is not open')
  return archived
}

/** The update card's live area inside the mounted About window. */
const aboutLiveArea = (wrapper: VueWrapper): string =>
  aboutOf(wrapper).find('.about-check-result').text()

beforeEach(() => {
  resetMockState(PROFILE)
  pinia = createPinia()
  setActivePinia(pinia)
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

describe('the opening load (DEF-001: the window syncs on open)', () => {
  it('the settled read renders the stored §6.5 values across the sections', async () => {
    const { wrapper } = mountWindow()
    await flushPromises()

    // The defaults section carries the stored scheme/base file (the
    // checked PROPERTY is the oracle — the :checked pseudo-class is
    // unreliable in happy-dom, the D-311 lesson).
    expect((schemeRadio(wrapper, 'A').element as HTMLInputElement).checked).toBe(true)
    expect((schemeRadio(wrapper, 'B').element as HTMLInputElement).checked).toBe(false)
    expect((baseFileSelect(wrapper).element as HTMLSelectElement).value).toBe('AGENTS.md')
    // The live sections render the STORE's numbers, not the seed's
    // demo ones (the re-plug reading); T-208's Logs section joined
    // them — retention, depth, then the revisions/entries/days
    // limits in DOM order (the Updates section carries the §6.5 flag
    // instead of a number input). The flag renders the stored value
    // (the fixture's true) — the T-209 draft's fresh-read seed.
    const numbers = wrapper.findAll('input.set-number')
    expect((numbers[0]?.element as HTMLInputElement).value).toBe('10')
    expect((numbers[1]?.element as HTMLInputElement).value).toBe('6')
    expect((numbers[2]?.element as HTMLInputElement).value).toBe('200')
    expect((numbers[3]?.element as HTMLInputElement).value).toBe('10000')
    expect((numbers[4]?.element as HTMLInputElement).value).toBe('180')
    expect(updatesFlag(wrapper).element.checked).toBe(true)
    // DEF-001's status line: the window says the settings apply
    // immediately (there is no Save button to look for).
    expect(wrapper.get('.set-status').text()).toContain('applied immediately')
  })

  it('the loading line renders while the opening read is in flight, then the sections', async () => {
    const real = ipc.commands.settingsGet
    let release!: (items: SettingItem[]) => void
    const gate = new Promise<SettingItem[]>((resolve) => {
      release = resolve
    })
    ipc.commands.settingsGet = () => gate
    try {
      const { wrapper } = mountWindow()
      await flushPromises()

      // In flight: the window claims no values yet (the store
      // fabricates no defaults) — the loading line stands in, VISIBLE
      // (it is a persistent live region toggled hidden, so the
      // attribute is absent while it speaks).
      const line = wrapper.get('.set-loading')
      expect(line.text()).toContain('Loading settings')
      expect(line.attributes('hidden')).toBeUndefined()
      expect(wrapper.find('.set-body > .ps-section').exists()).toBe(false)

      release(DEFAULT_SETTINGS.map((item) => ({ ...item })))
      await flushPromises()
      // Settled: the same element persists (the live region never
      // mounts with its text — the reliable-announcement posture),
      // now hidden.
      expect(wrapper.get('.set-loading').attributes('hidden')).toBe('')
      expect(wrapper.find('.set-body > .ps-section').exists()).toBe(true)
    } finally {
      ipc.commands.settingsGet = real
    }
  })

  it('a failed opening read renders the envelope with no controls; reopening retries', async () => {
    const real = ipc.commands.settingsGet
    ipc.commands.settingsGet = () =>
      Promise.reject(
        mockAppError('E_VALIDATION', 'errors.validation', { key: 'x', value: 'y', reason: 'z' }),
      )
    try {
      const { wrapper, dialog } = mountWindow()
      await flushPromises()

      // The envelope is the region's content; no section renders (the
      // store fabricates no defaults, D-284) and the loading line is
      // HIDDEN (the read settled, failed — the persistent region
      // stays in the DOM, silent).
      expect(wrapper.find('.app-error').exists()).toBe(true)
      expect(wrapper.find('.app-error').text()).toContain('E_VALIDATION')
      expect(wrapper.find('.set-body > .ps-section').exists()).toBe(false)
      expect(wrapper.get('.set-loading').attributes('hidden')).toBe('')

      // The window still closes (the only exit a failed open has).
      click(wrapper, 'button[value="close"]')
      await flushPromises()
      expect(dialog.open).toBe(false)
    } finally {
      ipc.commands.settingsGet = real
    }

    // Reopening is a fresh mount + a fresh read: the controls render.
    const { wrapper } = mountWindow()
    await flushPromises()
    expect(wrapper.find('.app-error').exists()).toBe(false)
    expect(wrapper.find('.set-body > .ps-section').exists()).toBe(true)
  })

  it('a failed reopen read leaves no controls (the draft seeds only from the read) and renders the envelope', async () => {
    // First opening settles: the store now holds a cached map.
    const first = mountWindow()
    await flushPromises()
    expect(first.wrapper.find('.set-body > .ps-section').exists()).toBe(true)
    click(first.wrapper, 'button[value="close"]')

    const real = ipc.commands.settingsGet
    ipc.commands.settingsGet = () =>
      Promise.reject(
        mockAppError('E_VALIDATION', 'errors.validation', { key: 'x', value: 'y', reason: 'z' }),
      )
    try {
      // The reopen's read fails; the store keeps its cached map, but
      // the draft seeds ONLY from a successful read — showing the
      // cache would claim a freshness the failed read just denied,
      // and a stale-cache edit would write stale members back over
      // the wire's newer values. No controls: the envelope is the
      // body's content and the loading line stays hidden.
      const second = mountWindow()
      await flushPromises()
      expect(second.wrapper.find('.app-error').exists()).toBe(true)
      expect(second.wrapper.find('.set-body > .ps-section').exists()).toBe(false)
      expect(second.wrapper.get('.set-loading').attributes('hidden')).toBe('')
    } finally {
      ipc.commands.settingsGet = real
    }
  })
})

describe('the AC: a changed default applies without a restart', () => {
  it('the scheme change lands on the wire map, the store and a second consumer — nothing remounts', async () => {
    const { wrapper, dialog } = mountWindow()
    await flushPromises()
    const probe = mountProbe()
    expect(probe.get('.scheme-probe').text()).toBe('A')

    await schemeRadio(wrapper, 'B').setValue(true)
    await flushPromises()

    // The wire: the mock's stored map carries the new default (the
    // canonical JSON text).
    expect(storedValue('default.scheme')).toBe('"B"')
    // The store: the response's fresh full map installed under the
    // newest generation (the D-284 contract) — no second read.
    const store = useSettingsStore()
    expect(store.values?.default.scheme).toBe('B')
    // The second consumer re-rendered the new value while staying
    // mounted (the probe mounted before the change and was never
    // remounted — that IS the without-restart half).
    expect(probe.get('.scheme-probe').text()).toBe('B')
    // The window itself stayed open and shows the applied value.
    expect(dialog.open).toBe(true)
    expect((schemeRadio(wrapper, 'B').element as HTMLInputElement).checked).toBe(true)
  })

  it('each defaults field applies: base file, the extra flags and their positions', async () => {
    const { wrapper } = mountWindow()
    const store = useSettingsStore()
    await flushPromises()
    const section = defaultsSection(wrapper)

    // The base file: the derived extra names follow it (D-20) and the
    // wire map carries the closed-list member.
    await baseFileSelect(wrapper).setValue('CLAUDE.md')
    await flushPromises()
    expect(storedValue('default.base_name')).toBe('"CLAUDE.md"')
    expect(store.values?.default.baseName).toBe('CLAUDE.md')
    const names = section.findAll('.ps-extra-row code')
    expect(names[0]?.text()).toBe('CLAUDE.local.md')
    expect(names[1]?.text()).toBe('CLAUDE.project.md')

    // The extra-local flag: the wire stores the §6.5 enabled+position
    // pair in the canonical struct order (the mock's documented
    // canonical form), and the position select wakes up.
    const checkboxes = section.findAll('input[type="checkbox"]')
    await (checkboxes[0] as DOMWrapper<HTMLInputElement>).setValue(true)
    await flushPromises()
    expect(storedValue('default.extra_local')).toBe('{"enabled":true,"position":"end"}')
    expect(store.values?.default.extraLocal).toBe(true)
    const positions = section.findAll('select.ps-pos-select')
    expect((positions[0] as DOMWrapper<HTMLSelectElement>).element.disabled).toBe(false)

    // The local position: start.
    await (positions[0] as DOMWrapper<HTMLSelectElement>).setValue('start')
    await flushPromises()
    expect(storedValue('default.extra_local')).toBe('{"enabled":true,"position":"start"}')
    expect(store.values?.default.extraLocalPos).toBe('start')

    // The extra-project pair: flag then position.
    await (checkboxes[1] as DOMWrapper<HTMLInputElement>).setValue(true)
    await flushPromises()
    expect(storedValue('default.extra_project')).toBe('{"enabled":true,"position":"end"}')
    await (section.findAll('select.ps-pos-select')[1] as DOMWrapper<HTMLSelectElement>).setValue(
      'start',
    )
    await flushPromises()
    expect(storedValue('default.extra_project')).toBe('{"enabled":true,"position":"start"}')
    expect(store.values?.default.extraProjectPos).toBe('start')
  })

  it('the scheme switch drives the conditional blocks: the extra files are scheme A only', async () => {
    const { wrapper } = mountWindow()
    await flushPromises()
    const section = defaultsSection(wrapper)
    expect(section.findAll('input[type="checkbox"]').length).toBe(2)

    await schemeRadio(wrapper, 'B').setValue(true)
    await flushPromises()
    // Scheme B: the extra-file block is gone, the marker-copy block is
    // in its place (the switch is not a vanish — SchemeFields' own
    // pins cover the full matrix; this is the window-level arm).
    expect(defaultsSection(wrapper).findAll('input[type="checkbox"]').length).toBe(0)
    expect(defaultsSection(wrapper).text()).toContain('Copy marker block')
    expect(storedValue('default.scheme')).toBe('"B"')
  })

  it('a fold during flight converges: the follow-up save carries only the delta', async () => {
    const real = ipc.commands.settingsSet
    const calls: SettingChange[][] = []
    let release!: () => void
    let firstCall = true
    ipc.commands.settingsSet = (changes) => {
      calls.push(changes)
      if (firstCall) {
        firstCall = false
        // The real command RUNS (the mock commits the change); only
        // the ANSWER is held back — the honest in-flight wire call.
        const answer = real(changes)
        return new Promise<SettingItem[]>((resolve) => {
          release = () => void answer.then(resolve)
        })
      }
      return real(changes)
    }
    try {
      const { wrapper } = mountWindow()
      await flushPromises()

      // Two control events inside one flight: the scheme change dials
      // the gated save, the base-file change folds and waits.
      await schemeRadio(wrapper, 'B').setValue(true)
      await baseFileSelect(wrapper).setValue('CLAUDE.md')
      expect(calls).toHaveLength(1)

      // The flight settles — the pending fold converges as a SECOND
      // save, and its diff runs against the freshly installed map:
      // exactly the base-file delta travels (the serialized flow never
      // re-sends the committed scheme change — the store refuses empty
      // diffs, and a re-send would be the caller bug its alarm names).
      release()
      await flushPromises()
      expect(calls).toHaveLength(2)
      expect(calls[1]).toEqual([{ key: 'default.base_name', value: '"CLAUDE.md"' }])
      const store = useSettingsStore()
      expect(store.values?.default.scheme).toBe('B')
      expect(store.values?.default.baseName).toBe('CLAUDE.md')
    } finally {
      ipc.commands.settingsSet = real
    }
  })

  it('a fold that converges back onto the in-flight save is a no-op ask — no dial, no refusal', async () => {
    // Revert-and-reapply inside one flight (scheme B, then A, then B):
    // the draft lands back on the value the in-flight save installed,
    // and the convergence iteration must SKIP the dial — the store
    // refuses empty diffs, and a save with nothing to change is the
    // caller bug its alarm names (the round-1 review reproduced the
    // refusal before the skip existed).
    const real = ipc.commands.settingsSet
    const calls: SettingChange[][] = []
    let release!: () => void
    let firstCall = true
    ipc.commands.settingsSet = (changes) => {
      calls.push(changes)
      if (firstCall) {
        firstCall = false
        const answer = real(changes)
        return new Promise<SettingItem[]>((resolve) => {
          release = () => void answer.then(resolve)
        })
      }
      return real(changes)
    }
    try {
      const { wrapper } = mountWindow()
      await flushPromises()

      await schemeRadio(wrapper, 'B').setValue(true)
      await schemeRadio(wrapper, 'A').setValue(true)
      await schemeRadio(wrapper, 'B').setValue(true)
      expect(calls).toHaveLength(1)

      // The flight settles: the draft equals the installed map — the
      // loop ends WITHOUT a second dial and without the store's
      // empty-diff envelope in the error region.
      release()
      await flushPromises()
      expect(calls).toHaveLength(1)
      expect(wrapper.find('.app-error').exists()).toBe(false)
      expect(useSettingsStore().values?.default.scheme).toBe('B')
    } finally {
      ipc.commands.settingsSet = real
    }
  })
})

describe("the §7.10 refusal posture (the window's error region)", () => {
  it('a refused save renders the envelope, keeps the window open, and the next attempt clears it', async () => {
    const real = ipc.commands.settingsSet
    let firstCall = true
    ipc.commands.settingsSet = (changes) => {
      if (firstCall) {
        firstCall = false
        return Promise.reject(
          mockAppError('E_VALIDATION', 'errors.validation', {
            key: 'default.scheme',
            value: '"B"',
            reason: 'the test refusal',
          }),
        )
      }
      return real(changes)
    }
    try {
      const { wrapper, dialog } = mountWindow()
      const store = useSettingsStore()
      await flushPromises()

      await schemeRadio(wrapper, 'B').setValue(true)
      await flushPromises()

      // The envelope renders in BaseModal's error region; the window
      // stays open; the store touched nothing (the stored map and the
      // store's values keep scheme A — DEF-001's "the previous value
      // stays") while the control keeps the user's value.
      const region = wrapper.find('.app-error')
      expect(region.exists()).toBe(true)
      expect(region.text()).toContain('E_VALIDATION')
      expect(dialog.open).toBe(true)
      expect(storedValue('default.scheme')).toBe('"A"')
      expect(store.values?.default.scheme).toBe('A')
      expect((schemeRadio(wrapper, 'B').element as HTMLInputElement).checked).toBe(true)

      // The next attempt (a different control) clears the region —
      // every ask leads it — and applies.
      await baseFileSelect(wrapper).setValue('CLAUDE.md')
      await flushPromises()
      expect(wrapper.find('.app-error').exists()).toBe(false)
      expect(storedValue('default.base_name')).toBe('"CLAUDE.md"')
      expect(store.values?.default.baseName).toBe('CLAUDE.md')
    } finally {
      ipc.commands.settingsSet = real
    }
  })

  it('a rejection that is not the envelope marks nothing (the wiring-bug posture)', async () => {
    const real = ipc.commands.settingsSet
    ipc.commands.settingsSet = () => Promise.reject(new Error('not an envelope'))
    try {
      const { wrapper, dialog } = mountWindow()
      await flushPromises()

      await schemeRadio(wrapper, 'B').setValue(true)
      await flushPromises()

      // The region stays empty: a non-envelope rejection is outside
      // the wire contract (the store's quiet posture) — the oracle is
      // the window's error REGION (BaseModal's), not the alert class.
      expect(wrapper.find('.modal-error').exists()).toBe(false)
      expect(wrapper.find('.app-error').exists()).toBe(false)
      expect(dialog.open).toBe(true)
    } finally {
      ipc.commands.settingsSet = real
    }
  })
})

describe('the close contract and the reopen-sync (DEF-001)', () => {
  it("the Close button and Esc both resolve the canonical 'close'", async () => {
    const { wrapper, dialog } = mountWindow()
    await flushPromises()

    click(wrapper, 'button[value="close"]')
    await flushPromises()
    expect(dialog.open).toBe(false)
    expect(dialog.result).toBe('close')

    // Reopen; Esc is BaseModal's canonical close (the window adds no
    // guard of its own — apply-on-change keeps nothing in flight that
    // would need holding).
    dialog.show(undefined)
    await flushPromises()
    const target = document.activeElement ?? document.body
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    expect(dialog.open).toBe(false)
    expect(dialog.result).toBe('close')
  })

  it('reopening syncs the controls with the stored settings — via the per-opening read, not the cache', async () => {
    const { wrapper: first, dialog } = mountWindow()
    await flushPromises()
    await schemeRadio(first, 'B').setValue(true)
    await flushPromises()
    expect(useSettingsStore().values?.default.scheme).toBe('B')

    click(first, 'button[value="close"]')
    await flushPromises()
    expect(dialog.open).toBe(false)

    // The WIRE moves underneath the cached store (the single-user app
    // has no other writer — the test moves the mock directly to make
    // the cache stale, the exact divergence the per-opening read
    // exists to heal): the wire holds scheme A again while the store
    // still caches B.
    const item = mockState().settings.find((candidate) => candidate.key === 'default.scheme')
    if (item === undefined) throw new Error('mock drift: no default.scheme in the map')
    item.value = '"A"'

    // A fresh mount: the controls carry the WIRE's value (the opening
    // read's answer seeded the draft) — NOT the cached B.
    const { wrapper: second } = mountWindow()
    await flushPromises()
    expect((schemeRadio(second, 'A').element as HTMLInputElement).checked).toBe(true)
    expect((schemeRadio(second, 'B').element as HTMLInputElement).checked).toBe(false)
  })

  it('a save committed mid-close heals the reopened controls (the draft seeds from the opening read)', async () => {
    // The P1 scenario: the wire commits while the window is already
    // closing; the reopen's read supersedes the save's store install
    // (the generation gate), so the CACHE cannot carry the write —
    // only the opening read can, and the reopened controls must show
    // its answer.
    const real = ipc.commands.settingsSet
    let release!: () => void
    let firstCall = true
    ipc.commands.settingsSet = (changes) => {
      if (firstCall) {
        firstCall = false
        // The real command RUNS (the mock commits scheme B); only the
        // answer is held — the honest in-flight wire call.
        const answer = real(changes)
        return new Promise<SettingItem[]>((resolve) => {
          release = () => void answer.then(resolve)
        })
      }
      return real(changes)
    }
    try {
      const { wrapper: first, dialog } = mountWindow()
      await flushPromises()
      await schemeRadio(first, 'B').setValue(true)
      // Close while the save is in flight (the recorded posture: the
      // window closes freely; the wire commits regardless).
      click(first, 'button[value="close"]')
      await flushPromises()
      expect(dialog.open).toBe(false)
      // The cache does NOT know the write: the save's install is
      // still pending (and will land superseded).
      expect(useSettingsStore().values?.default.scheme).toBe('A')

      // The reopen: its read answers the wire's committed truth (B)
      // and seeds the draft from it.
      const { wrapper: second, dialog: reopened } = mountWindow()
      await flushPromises()
      release()
      await flushPromises()
      expect(reopened.open).toBe(true)
      expect((schemeRadio(second, 'B').element as HTMLInputElement).checked).toBe(true)
      expect(useSettingsStore().values?.default.scheme).toBe('B')
      expect(second.find('.app-error').exists()).toBe(false)
    } finally {
      ipc.commands.settingsSet = real
    }
  })
})

describe('DEF-005: changing the defaults does not affect existing projects', () => {
  it("the section's hint carries the sentence; the section writes only default.* keys", async () => {
    const { wrapper } = mountWindow()
    await flushPromises()

    // The user-facing truth (the mock-up's sentence, verbatim).
    expect(defaultsSection(wrapper).text()).toContain(
      'Changing the defaults does not affect existing projects',
    )

    // The write surface: a change sends exactly the one default.*
    // change — no key outside the defaults group can leave this
    // section (the store's diff key set is the store spec's pin).
    const update = vi.spyOn(ipc.commands, 'settingsSet')
    await baseFileSelect(wrapper).setValue('CLAUDE.md')
    await flushPromises()
    const changes = update.mock.calls[0]?.[0] ?? []
    expect(changes).toEqual([{ key: 'default.base_name', value: '"CLAUDE.md"' }])
    for (const change of changes) {
      expect(change.key.startsWith('default.')).toBe(true)
    }
  })
})

describe('the §6.5 number fields go live (T-207: the M4 field through the window)', () => {
  it("the backup limit's boundaries: 0 refused (the wire keeps 10), 1 and 200 apply, 201 refused", async () => {
    const { wrapper } = mountWindow()
    await flushPromises()
    const update = vi.spyOn(ipc.commands, 'settingsSet')

    // 0 — §6.9's own "zero is not allowed" (BKP-005): the field's
    // error, NO dial, the wire and the store keep 10 (DEF-001: the
    // previous value stays until it is fixed).
    await retentionInput(wrapper).setValue('0')
    await flushPromises()
    const errors = visibleErrors(backupsSection(wrapper))
    expect(errors).toHaveLength(1)
    expect(errors[0]?.text()).toBe('Backups kept per file: an integer from 1 to 200 (§6.5).')
    expect(update).not.toHaveBeenCalled()
    expect(storedValue('backup.retention')).toBe('10')
    expect(useSettingsStore().values?.backup.retention).toBe(10)

    // 1 — the minimum applies.
    await retentionInput(wrapper).setValue('1')
    await flushPromises()
    expect(visibleErrors(backupsSection(wrapper))).toHaveLength(0)
    expect(storedValue('backup.retention')).toBe('1')

    // 200 — the maximum applies.
    await retentionInput(wrapper).setValue('200')
    await flushPromises()
    expect(visibleErrors(backupsSection(wrapper))).toHaveLength(0)
    expect(storedValue('backup.retention')).toBe('200')

    // 201 — above the range: refused again, the wire keeps 200.
    await retentionInput(wrapper).setValue('201')
    await flushPromises()
    expect(visibleErrors(backupsSection(wrapper))).toHaveLength(1)
    expect(storedValue('backup.retention')).toBe('200')
    expect(useSettingsStore().values?.backup.retention).toBe(200)
  })

  it("the scan depth's boundaries: 1 and 20 apply, 0 and 21 refused", async () => {
    const { wrapper } = mountWindow()
    await flushPromises()

    await depthInput(wrapper).setValue('20')
    await flushPromises()
    expect(visibleErrors(scanningSection(wrapper))).toHaveLength(0)
    expect(storedValue('scan.max_depth')).toBe('20')

    await depthInput(wrapper).setValue('21')
    await flushPromises()
    const errors = visibleErrors(scanningSection(wrapper))
    expect(errors).toHaveLength(1)
    expect(errors[0]?.text()).toBe('Maximum folder depth: an integer from 1 to 20 (§6.5).')
    expect(storedValue('scan.max_depth')).toBe('20')

    await depthInput(wrapper).setValue('1')
    await flushPromises()
    expect(visibleErrors(scanningSection(wrapper))).toHaveLength(0)
    expect(storedValue('scan.max_depth')).toBe('1')

    await depthInput(wrapper).setValue('0')
    await flushPromises()
    expect(visibleErrors(scanningSection(wrapper))).toHaveLength(1)
    expect(storedValue('scan.max_depth')).toBe('1')
  })

  it("each field's error state is its own: the retention's invalid draft never dims the depth", async () => {
    const { wrapper } = mountWindow()
    await flushPromises()

    // The retention goes invalid; the depth applies cleanly in the
    // same window (one save, one error — the OTHER field's).
    await retentionInput(wrapper).setValue('0')
    await depthInput(wrapper).setValue('9')
    await flushPromises()
    expect(visibleErrors(wrapper)).toHaveLength(1)
    expect(visibleErrors(wrapper)[0]?.text()).toContain('Backups kept per file')
    expect(storedValue('scan.max_depth')).toBe('9')
    expect(storedValue('backup.retention')).toBe('10')

    // The inverse: the depth's invalid draft, the retention applies.
    await depthInput(wrapper).setValue('0')
    await retentionInput(wrapper).setValue('50')
    await flushPromises()
    expect(visibleErrors(wrapper)).toHaveLength(1)
    expect(visibleErrors(wrapper)[0]?.text()).toContain('Maximum folder depth')
    expect(storedValue('backup.retention')).toBe('50')
    expect(storedValue('scan.max_depth')).toBe('9')
  })

  it('an invalid draft does not reach the store — no dial, and the input keeps the typed text', async () => {
    const { wrapper } = mountWindow()
    const store = useSettingsStore()
    await flushPromises()
    const update = vi.spyOn(ipc.commands, 'settingsSet')

    // Three invalid drafts in a row (out of range, non-integer,
    // empty): none dials, the wire keeps 10.
    await retentionInput(wrapper).setValue('0')
    await retentionInput(wrapper).setValue('5.5')
    await retentionInput(wrapper).setValue('')
    await flushPromises()

    expect(update).not.toHaveBeenCalled()
    expect(storedValue('backup.retention')).toBe('10')
    expect(store.values?.backup.retention).toBe(10)
    // The draft is local (M4): the input keeps the typed text — the
    // control shows the intent.
    expect((retentionInput(wrapper).element as HTMLInputElement).value).toBe('')

    // The valid value applies — exactly one change, canonical text.
    await retentionInput(wrapper).setValue('50')
    await flushPromises()
    expect(update).toHaveBeenCalledTimes(1)
    expect(update.mock.calls[0]?.[0]).toEqual([{ key: 'backup.retention', value: '50' }])
  })

  it('Enter in a number field is prevented — it must not submit the form and close the window', async () => {
    const { wrapper, dialog } = mountWindow()
    await flushPromises()

    // The window is a form(method="dialog") whose implicit submitter
    // is Close: an unprevented Enter in ANY text-entry field —
    // number inputs included — would close it (the demo's setForm
    // keydown; the HelpDialog round-1 P2-1 record). The field
    // prevents Enter; the value has already applied on input.
    const field = retentionInput(wrapper)
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    field.element.dispatchEvent(enter)
    await flushPromises()

    expect(enter.defaultPrevented).toBe(true)
    expect(dialog.open).toBe(true)
    expect(storedValue('backup.retention')).toBe('10')
  })
})

describe('the §6.5 logs limits go live (T-208: the M4 field through the window)', () => {
  it("the version limit's boundaries: 9 refused (the wire keeps 200), 10 and 1000 apply, 1001 refused", async () => {
    const { wrapper } = mountWindow()
    await flushPromises()
    const update = vi.spyOn(ipc.commands, 'settingsSet')

    // 9 — below the §6.5 range: the field's own error, NO dial, the
    // wire and the store keep 200 (DEF-001: the previous value stays
    // until it is fixed).
    await revisionsInput(wrapper).setValue('9')
    await flushPromises()
    const errors = visibleErrors(logsSection(wrapper))
    expect(errors).toHaveLength(1)
    expect(errors[0]?.text()).toBe('Versions per entity: an integer from 10 to 1000 (§6.5).')
    expect(update).not.toHaveBeenCalled()
    expect(storedValue('history.max_revisions')).toBe('200')
    expect(useSettingsStore().values?.history.maxRevisions).toBe(200)

    // 10 — the minimum applies (one canonical key delta).
    await revisionsInput(wrapper).setValue('10')
    await flushPromises()
    expect(visibleErrors(logsSection(wrapper))).toHaveLength(0)
    expect(storedValue('history.max_revisions')).toBe('10')
    expect(update.mock.calls[0]?.[0]).toEqual([{ key: 'history.max_revisions', value: '10' }])

    // 1000 — the maximum applies.
    await revisionsInput(wrapper).setValue('1000')
    await flushPromises()
    expect(visibleErrors(logsSection(wrapper))).toHaveLength(0)
    expect(storedValue('history.max_revisions')).toBe('1000')

    // 1001 — above the range: refused again, the wire keeps 1000.
    await revisionsInput(wrapper).setValue('1001')
    await flushPromises()
    expect(visibleErrors(logsSection(wrapper))).toHaveLength(1)
    expect(storedValue('history.max_revisions')).toBe('1000')
    expect(useSettingsStore().values?.history.maxRevisions).toBe(1000)
  })

  it("the log entries' boundaries: 999 refused (the wire keeps 10000), 1000 and 100000 apply, 100001 refused", async () => {
    const { wrapper } = mountWindow()
    await flushPromises()
    const update = vi.spyOn(ipc.commands, 'settingsSet')

    // 999 — below LOG-006's §6.5 range: the error, no dial, the wire
    // keeps the default 10000.
    await entriesInput(wrapper).setValue('999')
    await flushPromises()
    const errors = visibleErrors(logsSection(wrapper))
    expect(errors).toHaveLength(1)
    expect(errors[0]?.text()).toBe('Log entries kept: an integer from 1000 to 100000 (§6.5).')
    expect(update).not.toHaveBeenCalled()
    expect(storedValue('log.max_entries')).toBe('10000')

    // 1000 — the minimum applies.
    await entriesInput(wrapper).setValue('1000')
    await flushPromises()
    expect(visibleErrors(logsSection(wrapper))).toHaveLength(0)
    expect(storedValue('log.max_entries')).toBe('1000')

    // 100000 — the maximum applies (one canonical key delta).
    await entriesInput(wrapper).setValue('100000')
    await flushPromises()
    expect(visibleErrors(logsSection(wrapper))).toHaveLength(0)
    expect(storedValue('log.max_entries')).toBe('100000')
    expect(update.mock.calls[1]?.[0]).toEqual([{ key: 'log.max_entries', value: '100000' }])

    // 100001 — above the range: refused, the wire keeps 100000.
    await entriesInput(wrapper).setValue('100001')
    await flushPromises()
    expect(visibleErrors(logsSection(wrapper))).toHaveLength(1)
    expect(storedValue('log.max_entries')).toBe('100000')
    expect(useSettingsStore().values?.log.maxEntries).toBe(100000)
  })

  it("the log days' boundaries: 6 refused (the wire keeps 180), 7 and 3650 apply — and an entries edit preserves the drafted days", async () => {
    const { wrapper } = mountWindow()
    await flushPromises()
    const update = vi.spyOn(ipc.commands, 'settingsSet')

    // 6 — below LOG-006's §6.5 range: the error, no dial, the wire
    // keeps the default 180.
    await daysInput(wrapper).setValue('6')
    await flushPromises()
    const errors = visibleErrors(logsSection(wrapper))
    expect(errors).toHaveLength(1)
    expect(errors[0]?.text()).toBe('Days kept in the log: an integer from 7 to 3650 (§6.5).')
    expect(update).not.toHaveBeenCalled()
    expect(storedValue('log.max_days')).toBe('180')

    // 7 — the minimum applies; the sibling entries member is untouched.
    await daysInput(wrapper).setValue('7')
    await flushPromises()
    expect(visibleErrors(logsSection(wrapper))).toHaveLength(0)
    expect(storedValue('log.max_days')).toBe('7')
    expect(storedValue('log.max_entries')).toBe('10000')

    // 3650 — the maximum applies.
    await daysInput(wrapper).setValue('3650')
    await flushPromises()
    expect(storedValue('log.max_days')).toBe('3650')

    // The sibling-preservation arm: an entries edit composes the WHOLE
    // log pair from the draft — the drafted days ride along.
    await entriesInput(wrapper).setValue('50000')
    await flushPromises()
    expect(storedValue('log.max_entries')).toBe('50000')
    expect(storedValue('log.max_days')).toBe('3650')

    // 3651 — above the range: refused, the wire keeps 3650.
    await daysInput(wrapper).setValue('3651')
    await flushPromises()
    expect(visibleErrors(logsSection(wrapper))).toHaveLength(1)
    expect(storedValue('log.max_days')).toBe('3650')
    expect(useSettingsStore().values?.log.maxDays).toBe(3650)
  })

  it("each field's error state is its own: the revisions' invalid draft never dims the entries; a new field's error never dims a T-207 field", async () => {
    const { wrapper } = mountWindow()
    await flushPromises()

    // The revisions go invalid; the entries apply cleanly in the same
    // window (one save, one error — the revisions').
    await revisionsInput(wrapper).setValue('9')
    await entriesInput(wrapper).setValue('50000')
    await flushPromises()
    expect(visibleErrors(wrapper)).toHaveLength(1)
    expect(visibleErrors(wrapper)[0]?.text()).toContain('Versions per entity')
    expect(storedValue('log.max_entries')).toBe('50000')
    expect(storedValue('history.max_revisions')).toBe('200')

    // The inverse: the days go invalid, the revisions apply — and the
    // T-207 retention field's error/apply behavior is untouched by a
    // T-208 field's state (the independence is per-FIELD, not
    // per-section).
    await daysInput(wrapper).setValue('6')
    await revisionsInput(wrapper).setValue('500')
    await retentionInput(wrapper).setValue('0')
    await flushPromises()
    expect(visibleErrors(wrapper)).toHaveLength(2)
    // The DOM order is the sections' body order: Backups (1) before
    // Logs (3) — both stand at once.
    expect(visibleErrors(wrapper)[0]?.text()).toContain('Backups kept per file')
    expect(visibleErrors(wrapper)[1]?.text()).toContain('Days kept in the log')
    expect(storedValue('history.max_revisions')).toBe('500')
    expect(storedValue('log.max_days')).toBe('180')
    expect(storedValue('log.max_entries')).toBe('50000')
    expect(storedValue('backup.retention')).toBe('10')
  })

  it('an invalid logs draft does not reach the store — no dial, and the input keeps the typed text', async () => {
    const { wrapper } = mountWindow()
    const store = useSettingsStore()
    await flushPromises()
    const update = vi.spyOn(ipc.commands, 'settingsSet')

    // Three invalid drafts in a row (below the range, non-integer,
    // empty): none dials, the wire keeps 200.
    await revisionsInput(wrapper).setValue('9')
    await revisionsInput(wrapper).setValue('5.5')
    await revisionsInput(wrapper).setValue('')
    await flushPromises()

    expect(update).not.toHaveBeenCalled()
    expect(storedValue('history.max_revisions')).toBe('200')
    expect(store.values?.history.maxRevisions).toBe(200)
    // The draft is local (M4): the input keeps the typed text — the
    // control shows the intent.
    expect((revisionsInput(wrapper).element as HTMLInputElement).value).toBe('')

    // The valid value applies — exactly one change, canonical text.
    await revisionsInput(wrapper).setValue('500')
    await flushPromises()
    expect(update).toHaveBeenCalledTimes(1)
    expect(update.mock.calls[0]?.[0]).toEqual([{ key: 'history.max_revisions', value: '500' }])
  })

  it('a fold during a gated flight composes from the log draft: the follow-up save carries only the days delta and the wire keeps the applied entries', async () => {
    const real = ipc.commands.settingsSet
    const calls: SettingChange[][] = []
    let release!: () => void
    let firstCall = true
    ipc.commands.settingsSet = (changes) => {
      calls.push(changes)
      if (firstCall) {
        firstCall = false
        // The real command RUNS (the mock commits the entries change);
        // only the ANSWER is held back — the honest in-flight call.
        const answer = real(changes)
        return new Promise<SettingItem[]>((resolve) => {
          release = () => void answer.then(resolve)
        })
      }
      return real(changes)
    }
    try {
      const { wrapper } = mountWindow()
      await flushPromises()

      // The entries change dials the gated save; the days change folds
      // during the flight.
      await entriesInput(wrapper).setValue('50000')
      await flushPromises()
      await daysInput(wrapper).setValue('30')
      expect(calls).toHaveLength(1)

      // The flight settles: the follow-up save diffs against the
      // freshly installed map — ONLY the days delta travels, and the
      // applied entries survive (the fold composed from the DRAFT,
      // never from the mid-flight map that did not know 50000).
      release()
      await flushPromises()
      expect(calls).toHaveLength(2)
      expect(calls[1]).toEqual([{ key: 'log.max_days', value: '30' }])
      expect(storedValue('log.max_entries')).toBe('50000')
      expect(storedValue('log.max_days')).toBe('30')
      expect(useSettingsStore().values?.log.maxEntries).toBe(50000)
      expect(wrapper.find('.app-error').exists()).toBe(false)
    } finally {
      ipc.commands.settingsSet = real
    }
  })
})

describe("the excluded folder names (DEF-004's editable list, D-05)", () => {
  it('the settled read renders the seven §6.5 default chips', async () => {
    const { wrapper } = mountWindow()
    await flushPromises()

    const chips = scanningSection(wrapper).findAll('.set-excl-row .chip')
    expect(chips.map((chip) => chip.text())).toEqual([
      'node_modules',
      'vendor',
      '.git',
      'dist',
      'build',
      'target',
      '.venv',
    ])
  })

  it('Add (the button) appends the trimmed name — the wire list canonical, the input cleared', async () => {
    const { wrapper } = mountWindow()
    await flushPromises()
    const update = vi.spyOn(ipc.commands, 'settingsSet')

    await addRow(wrapper).get('input').setValue('  docs  ')
    click(wrapper, '.set-excl-add button')
    await flushPromises()

    const list = '["node_modules","vendor",".git","dist","build","target",".venv","docs"]'
    expect(storedValue('scan.exclude_names')).toBe(list)
    expect(useSettingsStore().values?.scan.excludeNames).toContain('docs')
    expect((addRow(wrapper).get('input').element as HTMLInputElement).value).toBe('')
    // A successful add refocuses the input (the demo verbatim) — the
    // next name is one keystroke away.
    expect(document.activeElement).toBe(addRow(wrapper).get('input').element)
    // The scan group's change is the one list delta.
    expect(update.mock.calls[0]?.[0]).toEqual([{ key: 'scan.exclude_names', value: list }])
  })

  it('Enter adds the name and does not close the dialog', async () => {
    const { wrapper, dialog } = mountWindow()
    await flushPromises()

    const field = addRow(wrapper).get('input')
    await field.setValue('logs')
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    field.element.dispatchEvent(enter)
    await flushPromises()

    // Enter is the add arm — and its default (the form's implicit
    // submit, whose submitter is Close) is prevented: the dialog
    // stays open.
    expect(enter.defaultPrevented).toBe(true)
    expect(storedValue('scan.exclude_names')).toContain('"logs"')
    expect((field.element as HTMLInputElement).value).toBe('')
    expect(dialog.open).toBe(true)
  })

  it('the empty draft is rejected with the demo sentence; whitespace-only hits the same arm', async () => {
    const { wrapper } = mountWindow()
    await flushPromises()
    const update = vi.spyOn(ipc.commands, 'settingsSet')
    const defaults = '["node_modules","vendor",".git","dist","build","target",".venv"]'

    await addRow(wrapper).get('input').setValue('')
    click(wrapper, '.set-excl-add button')
    await flushPromises()
    const errors = visibleErrors(scanningSection(wrapper))
    expect(errors).toHaveLength(1)
    expect(errors[0]?.text()).toBe(
      'Enter a folder name — empty or whitespace-only names are not allowed.',
    )
    expect(storedValue('scan.exclude_names')).toBe(defaults)
    expect(update).not.toHaveBeenCalled()
    expect(
      (addRow(wrapper).get('input').element as HTMLInputElement).getAttribute('aria-invalid'),
    ).toBe('true')

    // Whitespace-only trims to empty — the same rejection.
    await addRow(wrapper).get('input').setValue('   ')
    click(wrapper, '.set-excl-add button')
    await flushPromises()
    expect(visibleErrors(scanningSection(wrapper))).toHaveLength(1)
    expect(storedValue('scan.exclude_names')).toBe(defaults)
    expect(update).not.toHaveBeenCalled()
  })

  it('a duplicate is rejected, naming the name; the error clears on the next input', async () => {
    const { wrapper } = mountWindow()
    await flushPromises()
    const update = vi.spyOn(ipc.commands, 'settingsSet')
    const defaults = '["node_modules","vendor",".git","dist","build","target",".venv"]'

    await addRow(wrapper).get('input').setValue('node_modules')
    click(wrapper, '.set-excl-add button')
    await flushPromises()
    const errors = visibleErrors(scanningSection(wrapper))
    expect(errors).toHaveLength(1)
    expect(errors[0]?.text()).toBe('"node_modules" is already in the excluded list.')
    expect(storedValue('scan.exclude_names')).toBe(defaults)
    expect(update).not.toHaveBeenCalled()

    // The error clears as soon as the input changes (the demo's
    // setFieldError-on-input posture).
    await addRow(wrapper).get('input').setValue('x')
    await flushPromises()
    expect(visibleErrors(scanningSection(wrapper))).toHaveLength(0)
    expect(
      (addRow(wrapper).get('input').element as HTMLInputElement).getAttribute('aria-invalid'),
    ).toBe('false')
  })

  it("the chip's cross removes its row — the wire list updates", async () => {
    const { wrapper } = mountWindow()
    await flushPromises()

    const rows = () => scanningSection(wrapper).findAll('.set-excl-row')
    expect(rows()).toHaveLength(7)
    await rows()[1]?.find('button').trigger('click') // vendor's cross
    await flushPromises()

    expect(rows()).toHaveLength(6)
    expect(storedValue('scan.exclude_names')).toBe(
      '["node_modules",".git","dist","build","target",".venv"]',
    )
    expect(useSettingsStore().values?.scan.excludeNames).not.toContain('vendor')
  })

  it('a fold during a gated flight composes from the draft: the follow-up save carries only the depth delta and the wire keeps the added name', async () => {
    const real = ipc.commands.settingsSet
    const calls: SettingChange[][] = []
    let release!: () => void
    let firstCall = true
    ipc.commands.settingsSet = (changes) => {
      calls.push(changes)
      if (firstCall) {
        firstCall = false
        // The real command RUNS (the mock commits the list change);
        // only the ANSWER is held back — the honest in-flight call.
        const answer = real(changes)
        return new Promise<SettingItem[]>((resolve) => {
          release = () => void answer.then(resolve)
        })
      }
      return real(changes)
    }
    try {
      const { wrapper } = mountWindow()
      await flushPromises()

      // The add dials the gated save; the depth change folds during
      // the flight.
      await addRow(wrapper).get('input').setValue('logs')
      click(wrapper, '.set-excl-add button')
      await flushPromises()
      await depthInput(wrapper).setValue('9')
      expect(calls).toHaveLength(1)

      // The flight settles: the follow-up save diffs against the
      // freshly installed map — ONLY the depth delta travels, and the
      // added name survives (the fold composed from the DRAFT, never
      // from the mid-flight map that did not know the name).
      release()
      await flushPromises()
      expect(calls).toHaveLength(2)
      expect(calls[1]).toEqual([{ key: 'scan.max_depth', value: '9' }])
      expect(storedValue('scan.exclude_names')).toBe(
        '["node_modules","vendor",".git","dist","build","target",".venv","logs"]',
      )
      expect(storedValue('scan.max_depth')).toBe('9')
      expect(useSettingsStore().values?.scan.maxDepth).toBe(9)
      expect(wrapper.find('.app-error').exists()).toBe(false)
    } finally {
      ipc.commands.settingsSet = real
    }
  })
})

describe('the Updates section goes live (T-209: the §6.5 flag and the openings)', () => {
  it('the check-at-startup flag applies live: OFF writes the one-key delta, ON writes it back', async () => {
    const saveSpy = vi.spyOn(ipc.commands, 'settingsSet')
    const { wrapper } = mountWindow()
    await flushPromises()
    expect(updatesFlag(wrapper).element.checked).toBe(true)

    // OFF: the §6.5 boolean's canonical wire text, one delta.
    await updatesFlag(wrapper).setValue(false)
    await flushPromises()
    expect(saveSpy.mock.calls[0]?.[0]).toEqual([{ key: 'update.check_on_start', value: 'false' }])
    expect(storedValue('update.check_on_start')).toBe('false')
    expect(useSettingsStore().values?.update.checkOnStart).toBe(false)
    expect(updatesFlag(wrapper).element.checked).toBe(false)

    // ON: the vocabulary's other member, the same one-key shape.
    await updatesFlag(wrapper).setValue(true)
    await flushPromises()
    expect(saveSpy.mock.calls[1]?.[0]).toEqual([{ key: 'update.check_on_start', value: 'true' }])
    expect(storedValue('update.check_on_start')).toBe('true')
    expect(useSettingsStore().values?.update.checkOnStart).toBe(true)
    expect(updatesFlag(wrapper).element.checked).toBe(true)
    expect(wrapper.find('.app-error').exists()).toBe(false)
  })

  it('a flag fold during a gated flight composes from the drafts: the follow-up save carries only the flag delta and the wire keeps the applied retention', async () => {
    const real = ipc.commands.settingsSet
    const calls: SettingChange[][] = []
    let release!: () => void
    let firstCall = true
    ipc.commands.settingsSet = (changes) => {
      calls.push(changes)
      if (firstCall) {
        firstCall = false
        // The real command RUNS (the mock commits the retention);
        // only the ANSWER is held back — the honest in-flight call.
        const answer = real(changes)
        return new Promise<SettingItem[]>((resolve) => {
          release = () => void answer.then(resolve)
        })
      }
      return real(changes)
    }
    try {
      const { wrapper } = mountWindow()
      await flushPromises()

      // The retention change dials the gated save; the flag folds
      // during the flight.
      await retentionInput(wrapper).setValue('50')
      await flushPromises()
      await updatesFlag(wrapper).setValue(false)
      expect(calls).toHaveLength(1)

      // The flight settles: the follow-up save diffs against the
      // freshly installed map — ONLY the flag delta travels, and the
      // applied retention survives.
      release()
      await flushPromises()
      expect(calls).toHaveLength(2)
      expect(calls[1]).toEqual([{ key: 'update.check_on_start', value: 'false' }])
      expect(storedValue('backup.retention')).toBe('50')
      expect(storedValue('update.check_on_start')).toBe('false')
      expect(useSettingsStore().values?.update.checkOnStart).toBe(false)
      expect(wrapper.find('.app-error').exists()).toBe(false)
    } finally {
      ipc.commands.settingsSet = real
    }
  })

  it('Check for updates opens the About window and starts the check — the mounted window dials update_check over the real mock (UPD-001)', async () => {
    const checkSpy = vi.spyOn(ipc.commands, 'updateCheck')
    const { wrapper } = mountWindow()
    await flushPromises()

    // The AC's oracle end-to-end: the section's button dials the
    // registry, the harness mounts the REAL About window, and the
    // opening intent starts the card's check flow — the mock's settled
    // verdict lands as the checked state (no click in the About
    // window itself).
    updatesButton(wrapper, 'Check for updates').click()
    await flushPromises()
    await settleUntil(() => aboutLiveArea(wrapper).includes('latest version'))
    expect(checkSpy).toHaveBeenCalledTimes(1)
    // The About window is the REAL registry window, stacked over the
    // Settings window (which stays mounted underneath).
    expect(aboutOf(wrapper).find('h2').text()).toBe('About')
    expect(wrapper.find('.set-body').exists()).toBe(true)
    expect(wrapper.find('.app-error').exists()).toBe(false)
  })

  it('the bare About… open renders the at-rest state and dials no check', async () => {
    const checkSpy = vi.spyOn(ipc.commands, 'updateCheck')
    const { wrapper } = mountWindow()
    await flushPromises()

    updatesButton(wrapper, 'About…').click()
    await flushPromises()
    // The at-rest state is the startup verdict (the mock's settled
    // default) — no check dialed by the bare opening.
    await settleUntil(() => aboutLiveArea(wrapper).includes('latest version'))
    expect(checkSpy).not.toHaveBeenCalled()
    expect(aboutOf(wrapper).find('h2').text()).toBe('About')
  })

  it('Excluded paths… opens the D-10 window and dials no check (the recorded deferral)', async () => {
    const checkSpy = vi.spyOn(ipc.commands, 'updateCheck')
    const { wrapper, dialogs } = mountWindow()
    await flushPromises()

    updatesButton(wrapper, 'Excluded paths…').click()
    await flushPromises()
    // The real excluded-paths window mounts (self-contained — its own
    // exclusions_list read; the empty profile shows the empty line).
    expect(excludedOf(wrapper).find('h2').text()).toBe('Excluded paths')
    expect(wrapper.find('.about-check-result').exists()).toBe(false)
    expect(checkSpy).not.toHaveBeenCalled()
    expect(dialogs.current.value.some((entry) => entry.kind === 'help.about')).toBe(false)
  })

  it('Archived projects… opens the D-10 window (the store-fed world, T-439)', async () => {
    const checkSpy = vi.spyOn(ipc.commands, 'updateCheck')
    const { wrapper, dialogs } = mountWindow()
    await flushPromises()

    updatesButton(wrapper, 'Archived projects…').click()
    await flushPromises()
    // The real archived window mounts (self-contained since T-439 —
    // the projects store's include_archived read; this spec's profile
    // has no archived rows, so the window shows its empty line). The
    // D-331 recorded-inert reading retired with the seed stand-in.
    expect(archivedOf(wrapper).find('h2').text()).toBe('Archived projects')
    expect(wrapper.find('.set-body').exists()).toBe(true) // Settings stays mounted underneath
    expect(dialogs.current.value.some((entry) => entry.kind === 'projects.archived')).toBe(true)
    expect(checkSpy).not.toHaveBeenCalled()
  })

  it("the flag OFF composes with About's disabled literal: the unchecked checkbox beside the settings-off line", async () => {
    // The mock's startup-status posture: the 'disabled' literal IS the
    // flag-off verdict (the backend's session tail gates on the same
    // §6.5 key; the card renders the verdict it is handed, UPD-001).
    setMockStartupUpdateStatus({ status: 'disabled' })
    const checkSpy = vi.spyOn(ipc.commands, 'updateCheck')
    const { wrapper } = mountWindow()
    await flushPromises()

    // The real §6.5 write first, then the bare opening: the two faces
    // of one fact in one scene — the Settings checkbox unchecked, the
    // About card's settings-off line.
    await updatesFlag(wrapper).setValue(false)
    await flushPromises()
    updatesButton(wrapper, 'About…').click()
    await flushPromises()
    await settleUntil(() => aboutLiveArea(wrapper).includes('turned off'))
    expect(updatesFlag(wrapper).element.checked).toBe(false)
    expect(checkSpy).not.toHaveBeenCalled()
  })
})

describe('the Diagnostics section renders in the settled body (T-210, D-333)', () => {
  it('the sixth section renders after Updates; its at-rest journal read rides the real mock IPC', async () => {
    // Both probes installed BEFORE the mount: the records fetch fires
    // when the settled gate renders the section.
    const journalProbe = vi.spyOn(ipc.commands, 'activityList')
    const verifyProbe = vi.spyOn(ipc.commands, 'dbVerify')
    const { wrapper } = mountWindow()
    await flushPromises()

    const section = sectionAt(wrapper, 5)
    expect(section.text()).toContain(i18n.global.t('settings.diagnosticsTitle'))
    // The read-only section joins no draft (D-333 reading 7): no
    // editable control entered the window's ask machinery — the
    // §6.5 number fields stay the five landed ones.
    expect(section.find('input.set-number').exists()).toBe(false)

    // The records read carried the explicit diagnostic opt-in (the
    // LOG-005 gate); the invariant check stays ON DEMAND — no sweep
    // at the opening (D-333 reading 2).
    expect(journalProbe).toHaveBeenCalledTimes(1)
    expect(journalProbe.mock.calls[0]?.[0]?.include_diagnostic).toBe(true)
    expect(verifyProbe).not.toHaveBeenCalled()
  })
})

/** Drains the macrotask queue until the predicate holds (the house
 * settle idiom, the About card spec's shape): a settled answer IS the
 * flow's state. */
async function settleUntil(predicate: () => boolean): Promise<void> {
  for (let round = 0; round < 100; round += 1) {
    await flushPromises()
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error('the window did not settle within the drain bound')
}
