// The About window's fact pins (T-212, UPD-005, REL-004) mounted
// through the WINDOW (the update card's owner) over the REAL mock IPC
// backend — Vitest runs against the mocks (vite.config.ts's env), so
// `ipc.commands` IS the mock here and the window's mount read drives
// the real `app_info` arm. The oracles are the spec's literals
// (UPD-005's identifier/author/dual-license facts and channel line,
// REL-004's repository), the wire answers themselves (the window
// renders `app_info` verbatim — the DOM must equal the wire) and the
// prototype's markup literals (the linked license hrefs) plus the
// generated licenses resource (REL-004 — the DOM must equal the
// resource, with independent spot-check rows) — not the component's
// internals. The failure arms
// are synthesized at the facade seam (the App.spec.ts idiom: a runtime
// stub of the commands object, no module mocks), shaped like the real
// backend's answer (the D-037 fallback: `E_DB_LOCKED` with the
// DataRootMissing diagnostic, app_support.rs:55-67).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
// @ts-expect-error node builtins are not part of the src tsconfig
// project (the VariantPopover.spec pattern); vitest runs in Node, so
// the import resolves at runtime.
import { readFileSync } from 'node:fs'
import { createPinia } from 'pinia'
import AboutDialog from './AboutDialog.vue'
import { DEPENDENCY_LICENSES } from './about-facts'
import { resetSessionInstallFact } from './AboutUpdateCard.vue'
import type { AppDialogs } from '../ui/app-dialogs'
import { useDialog } from '../ui/useDialog'
import { i18n } from '../../i18n'
import { ipc, type AppErrorWire } from '../../ipc'
import { mockAppError } from '../../ipc/mock/errors'
import { resetMockState, setMockStartupUpdateStatus } from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'

/** A small pinned world (the window reads no fixture data, but the
 * update card's sync store load-on-open reads the projects list). */
const PROFILE: FixtureProfile = {
  seed: 31,
  projects: 2,
  instructions: 1,
  headings: 0,
  assignments: 0,
  archivedProjects: 0,
  variantsPerInstruction: 1,
  exclusions: 0,
}

const mounted: VueWrapper[] = []

/** Mounts the About window open over a FRESH Pinia (the update card
 * reads the sync store). The opening is bare (D-326 reading 1): the
 * window reads its own `app_info` on mount. */
const mountWindow = (): VueWrapper => {
  const dialog = useDialog<
    AppDialogs['help.about']['payload'],
    AppDialogs['help.about']['result']
  >()
  dialog.show({})
  const wrapper = mount(AboutDialog, {
    props: { dialog },
    global: { plugins: [i18n, createPinia()] },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return wrapper
}

/** Drains the macrotask queue until the predicate holds (the house
 * settle idiom): a settled answer IS the flow's state. */
async function settleUntil(predicate: () => boolean): Promise<void> {
  for (let round = 0; round < 100; round += 1) {
    await flushPromises()
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error('the window did not settle within the drain bound')
}

beforeEach(() => {
  // The card's session install fact is module state (its registry
  // idiom): a fresh test is a fresh session.
  resetSessionInstallFact()
  resetMockState(PROFILE)
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

/** The `.about-row` whose label names the fact (the definition rows
 * are the mock-up's field rendering; the labels are catalog text). */
const rowOf = (wrapper: VueWrapper, label: string): DOMWrapper<Element> => {
  const row = wrapper.findAll('.about-row').find((el) => el.find('dt').text() === label)
  if (row === undefined) throw new Error(`no fact row labeled ${label}`)
  return row
}

const rowValueOf = (wrapper: VueWrapper, label: string): string =>
  rowOf(wrapper, label).find('dd').text()

const rowLinksOf = (wrapper: VueWrapper, label: string): { text: string; href: string }[] =>
  rowOf(wrapper, label)
    .findAll('a')
    .map((a) => ({ text: a.text(), href: a.attributes('href') ?? '' }))

const closeButtonOf = (wrapper: VueWrapper): DOMWrapper<Element> =>
  wrapper.find('.modal-actions button')

describe('AboutDialog facts (T-212, UPD-005/REL-004 over the real mock IPC)', () => {
  it('renders every app_info fact: brand chip, version, identifier, author, repository', async () => {
    const wire = await ipc.commands.appInfo()
    const wrapper = mountWindow()
    await settleUntil(() => wrapper.find('.about-brand').exists())

    // The brand line: the static product name with the wire's version
    // chip (the chip and the row show the SAME wire fact).
    expect(wrapper.find('.about-brand').text()).toContain('EunomiaSync')
    expect(wrapper.find('.about-brand .chip').text()).toBe(wire.version)
    expect(rowValueOf(wrapper, 'Version')).toBe(wire.version)
    // UPD-005/REL-004's identifier literal, in the row's code element.
    expect(wrapper.find('.about-info code').text()).toBe('pro.yepbro.eunomiasync')
    // The author renders the wire's Cargo manifest form verbatim
    // (UPD-005's author fact: Den Brooks, denis@yepbro.pro).
    expect(wire.author).toBe('Den Brooks <denis@yepbro.pro>')
    expect(rowValueOf(wrapper, 'Author')).toBe(wire.author)
    // The repository: the wire's URL as the href, its scheme-stripped
    // form as the label (D-326 reading 5 — one source, display
    // derivation). The label oracle is the prototype's independent
    // literal (docs/prototype/index.html 3851), not the production
    // expression mirrored (review round 1 P3-1 — a wrong-but-consistent
    // derivation must still redden).
    expect(wire.repository).toBe('https://github.com/yepbro/EunomiaSync')
    const repositoryLink = rowOf(wrapper, 'Repository').find('a')
    expect(repositoryLink.attributes('href')).toBe(wire.repository)
    expect(repositoryLink.text()).toBe('github.com/yepbro/EunomiaSync')
  })

  it('renders the dual-license display (both linked texts, the prototype hrefs) and the D-27 channel line', async () => {
    const wire = await ipc.commands.appInfo()
    const wrapper = mountWindow()
    await settleUntil(() => wrapper.find('.about-brand').exists())

    // The license row: the display form of the wire's dual-license fact
    // (the wire's SPDX `MIT OR Apache-2.0` names both licenses; the
    // display links them by the prototype's hrefs).
    expect(wire.license).toBe('MIT OR Apache-2.0')
    expect(rowValueOf(wrapper, 'License')).toContain('Dual license:')
    expect(rowLinksOf(wrapper, 'License')).toEqual([
      { text: 'MIT License', href: 'https://opensource.org/license/mit' },
      {
        text: 'Apache License, Version 2.0',
        href: 'https://www.apache.org/licenses/LICENSE-2.0',
      },
    ])

    // The channel row: the D-27 posture line (UPD-005's "stable —
    // signed updates via the Tauri updater (D-27)", REL-004's releases
    // fact) — catalog text, no wire field, no interpolation.
    expect(rowValueOf(wrapper, 'Update channel')).toBe(
      'stable — signed updates via the Tauri updater from GitHub Releases',
    )
  })

  it('renders the generated dependency-licenses resource inside the collapsible details, closed at rest (REL-004, the T-235 seam served)', async () => {
    const wrapper = mountWindow()
    await settleUntil(() => wrapper.find('.about-brand').exists())

    const details = wrapper.find('details.about-licenses')
    expect(details.exists()).toBe(true)
    const detailsEl = details.element
    if (!(detailsEl instanceof HTMLDetailsElement)) throw new Error('no details element')
    // Closed at rest; opening reveals the generated resource (D-481):
    // every row rendered, the DOM equal to the module's data — the
    // same verbatim posture the wire facts use.
    expect(detailsEl.open).toBe(false)
    detailsEl.open = true
    const list = details.find('.about-license-list')
    // The generated list's scroll region is keyboard-reachable
    // (T-405's scrollable-region-focusable fix, WCAG 2.1.1 — the P2-1
    // review finding): the list carries tabindex="0".
    expect(list.attributes('tabindex')).toBe('0')
    const rows = details.findAll('.about-license-list li')
    expect(rows.map((row) => row.text())).toEqual([...DEPENDENCY_LICENSES])
    // Independent spot-checks, not the module's own data: one Rust-side
    // row and one npm-side row the app verifiably depends on (tauri's
    // declared expression, vue's MIT) — a broken side of the generator
    // loses its row here.
    expect(rows.some((row) => /^tauri \d+\.\d+\.\d+ — Apache-2\.0 OR MIT$/.test(row.text()))).toBe(
      true,
    )
    expect(rows.some((row) => /^vue \d+\.\d+\.\d+ — MIT$/.test(row.text()))).toBe(true)
    // The hint keeps the prototype's sentence, now true; the demo-data
    // prefix retired with the stub (rule 11, D-326 P3-5).
    expect(details.find('.ps-hint').text()).toBe('The full list is generated at build time.')
  })

  it('the focused license list keeps the house focus ring — the inset offset (the css source pin, T-559)', () => {
    // The rule's provenance: D-481's review P2-1 landed the rule while
    // the T-235 battery pinned only the tabindex="0" DOM half (T-556
    // added the manual-smoke row) — this pin closes that css half
    // (T-559). The ring definition is the global UI-021 :focus-visible
    // rule (theme.spec pins it); the component adds only the list's
    // inset offset (the .variants-popover idiom — no new pattern,
    // D-356 reading 2). The readFileSync indirection is load-bearing
    // (the MatrixGrid.spec pattern): vite rewrites a literal-URL
    // new URL() into an asset reference, so the relative path rides a
    // variable. Both files are read COMMENT-STRIPPED (the theme.spec
    // posture): a commented-out rule or import cannot fake the pin.
    // The block body is EQUALITY-pinned so any extra declaration
    // smuggled into the rule reds the pin (the VariantPopover round-1
    // P3-2 strengthening); and the stylesheet must stay IMPORTED for
    // the ring to reach the app at all (the MatrixGrid round-1 P3-6b
    // lesson).
    const stripComments = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, '')
    const cssRelative = './about.css'
    const css = stripComments(readFileSync(new URL(cssRelative, import.meta.url), 'utf8'))
    const block = css.match(/\.about-license-list:focus-visible \{([^}]*)\}/)
    if (block === null) {
      throw new Error(
        'about.css: no .about-license-list:focus-visible rule — the inset-ring pin has nothing to assert',
      )
    }
    expect(block[1].trim()).toBe('outline-offset: -2px;')
    const mainCssRelative = '../../assets/main.css'
    const mainCss = stripComments(readFileSync(new URL(mainCssRelative, import.meta.url), 'utf8'))
    expect(mainCss).toMatch(/@import '\.\.\/components\/about\/about\.css';/)
  })

  it('composes the update card (T-211, untouched): the startup verdict renders at rest inside the window', async () => {
    const wrapper = mountWindow()
    await settleUntil(() => wrapper.find('.about-brand').exists())

    // The card's at-rest state is the startup verdict (D-319 reading 7),
    // rendered inside the window's own update block — the mock's reset
    // arm is `completed`/up-to-date, so the honest at-rest line is the
    // latest-version one.
    const update = wrapper.find('.about-update')
    expect(update.exists()).toBe(true)
    await settleUntil(() => update.find('.about-check-result').text().length > 0)
    expect(update.find('.about-check-result').text()).toContain('You are on the latest version')
    expect(update.find('button').text()).toBe('Check for updates')
  })

  it('closing with the Close button resolves the typed close result and hides the window', async () => {
    const dialog = useDialog<
      AppDialogs['help.about']['payload'],
      AppDialogs['help.about']['result']
    >()
    dialog.show({})
    const wrapper = mount(AboutDialog, {
      props: { dialog },
      global: { plugins: [i18n, createPinia()] },
      attachTo: document.body,
    })
    mounted.push(wrapper)
    await settleUntil(() => wrapper.find('.about-brand').exists())

    const el = closeButtonOf(wrapper).element
    if (!(el instanceof HTMLButtonElement)) throw new Error('no Close button')
    expect(el.getAttribute('value')).toBe('close')
    expect(closeButtonOf(wrapper).text()).toBe('Close')

    // happy-dom does not implement dialog form submission (the
    // BaseModal.spec header): Chromium's submit-close replayed — the UA
    // writes the submitting button's value into returnValue, closes the
    // dialog and fires `close`; the window's onClose maps it onto the
    // typed union and hides (review round 1 P3-4: the typed result is
    // exercised, not assumed from the markup).
    const dialogEl = wrapper.find('dialog').element
    if (!(dialogEl instanceof HTMLDialogElement)) throw new Error('no dialog element')
    dialogEl.returnValue = el.value
    dialogEl.open = false
    dialogEl.dispatchEvent(new Event('close'))
    await flushPromises()
    expect(dialog.open).toBe(false)
    expect(dialog.result).toBe('close')
  })
})

describe('AboutDialog failed read (the D-326 reading 4 posture)', () => {
  it('lifts the read envelope into the error region and claims no facts over a failed read', async () => {
    const real = ipc.commands.appInfo
    // The real backend's own failure shape (app_support.rs:55-67, the
    // D-037 fallback): E_DB_LOCKED with the DataRootMissing diagnostic
    // in the details — the shape AppErrorAlert's "why" row renders
    // (review round 1 P3-3: the envelope is the real shape AND its
    // region rendering is asserted, not just its presence).
    ipc.commands.appInfo = async () => {
      throw {
        code: 'E_DB_LOCKED',
        message_key: 'errors.db_locked',
        params: {},
        details: {
          os_code: null,
          os_kind: 'DataRootMissing',
          os_message: 'the data directory was not resolved at startup',
        },
      } satisfies AppErrorWire
    }
    try {
      const wrapper = mountWindow()
      await settleUntil(() => wrapper.find('.modal-error').exists())

      // The region carries the envelope's story: the §10 code and the
      // os_kind diagnostic (AppErrorAlert's why row).
      const region = wrapper.find('.modal-error')
      expect(region.text()).toContain('E_DB_LOCKED')
      expect(region.text()).toContain('DataRootMissing')

      // The fact block never renders over a failed read (the
      // loadFailed posture): no brand line, no rows, no empty claims.
      expect(wrapper.find('.about-brand').exists()).toBe(false)
      expect(wrapper.find('.about-info').exists()).toBe(false)
      // The static parts keep the window whole and usable.
      expect(wrapper.find('details.about-licenses').exists()).toBe(true)
      expect(wrapper.find('.about-update').exists()).toBe(true)
      expect(closeButtonOf(wrapper).exists()).toBe(true)
    } finally {
      ipc.commands.appInfo = real
    }
  })

  it('stays quiet on a non-envelope rejection: no region, no facts, the window whole', async () => {
    const real = ipc.commands.appInfo
    ipc.commands.appInfo = async () => {
      throw new Error('app_info failed')
    }
    try {
      const wrapper = mountWindow()
      await settleUntil(() => !wrapper.find('.about-info').exists())

      expect(wrapper.find('.modal-error').exists()).toBe(false)
      expect(wrapper.find('.about-brand').exists()).toBe(false)
      expect(wrapper.find('.about-info').exists()).toBe(false)
      expect(closeButtonOf(wrapper).exists()).toBe(true)
    } finally {
      ipc.commands.appInfo = real
    }
  })

  it('keeps an envelope the card already lifted when the read rejects non-envelope (review round 1 P2-1)', async () => {
    // The ordering the reviewer named: the child mounts first, so the
    // card's startup `failed` arm lifts its §10 envelope BEFORE the
    // parent's read settles — and that envelope is a successful wire
    // answer, present whatever the read then does. The guard's
    // keep-previous-state contract: the non-envelope rejection marks
    // nothing and must not wipe the card's alert.
    setMockStartupUpdateStatus({
      status: 'failed',
      error: mockAppError('E_UPDATE_FAILED', 'errors.update_failed'),
    })
    const real = ipc.commands.appInfo
    ipc.commands.appInfo = async () => {
      throw new Error('app_info failed')
    }
    try {
      const wrapper = mountWindow()
      await settleUntil(() => wrapper.find('.modal-error').exists())
      expect(wrapper.find('.modal-error').text()).toContain(
        'The update check or installation failed',
      )
      await settleUntil(() => !wrapper.find('.about-info').exists())
      // The read's rejection settled; the card's envelope still shows.
      expect(wrapper.find('.modal-error').text()).toContain(
        'The update check or installation failed',
      )
    } finally {
      ipc.commands.appInfo = real
    }
  })
})
