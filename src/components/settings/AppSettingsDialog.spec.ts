// The app Settings window's pins (T-206, DEF-001…005, §6.5): the
// acceptance's oracle — a changed default applies WITHOUT a restart
// (the save → the store's fresh-map install → the wire map, the store
// and a second consumer all carry the new value while the window
// stays mounted) — plus the section's fields (scheme, base file, the
// extra files with positions), the serialized apply-on-change flow,
// the §7.10 refusal posture in the window's error region, the
// opening-read states (loading / failure / retry), DEF-001's
// reopen-sync, the close contract, and the DEF-005 hint.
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
import { defineComponent, h } from 'vue'
import AppSettingsDialog from './AppSettingsDialog.vue'
import type { AppSettingsResult } from './AppSettingsDialog.vue'
import { useDialog, type Dialog } from '../ui/useDialog'
import { i18n } from '../../i18n'
import { ipc } from '../../ipc'
import { mockAppError } from '../../ipc/mock/errors'
import { mockState, resetMockState } from '../../ipc/mock/state'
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

/** A real click (the house idiom for dialog buttons: the native
 * activation is what drives a method="dialog" submit). */
const click = (wrapper: VueWrapper, selector: string): void => {
  const el = wrapper.find(selector).element
  if (!(el instanceof HTMLButtonElement)) throw new Error(`no button at ${selector}`)
  el.click()
}

const mountWindow = (): { wrapper: VueWrapper; dialog: SettingsDialog } => {
  const dialog = useDialog<void, AppSettingsResult>()
  dialog.show(undefined)
  const wrapper = mount(AppSettingsDialog, {
    props: { dialog },
    global: { plugins: [i18n, pinia] },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return { wrapper, dialog }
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
    // The skeleton sections render the STORE's numbers, not the seed's
    // demo ones (the re-plug reading): retention, then scan depth.
    const numbers = wrapper.findAll('input.set-number')
    expect((numbers[0]?.element as HTMLInputElement).value).toBe('10')
    expect((numbers[1]?.element as HTMLInputElement).value).toBe('6')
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
