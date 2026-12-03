// The About window's update-card pins (T-211, UPD-001…003, UPD-006,
// REL-002, §10's E_UPDATE_FAILED row) mounted through the WINDOW (the
// card's owner, D-319 reading 1) over the REAL mock IPC backend —
// Vitest runs against the mocks (vite.config.ts's env), so
// `ipc.commands` IS the mock here and the card's flows drive the real
// protocol arms: the `needsConfirmation` confirmation (nothing starts
// without it), the cancel latch's `cancelled` outcome, the driven
// available verdict (`setMockUpdateCheckVerdict`), the staged §10
// failure latches and the sync store's `is_running` read (the AC's
// oracle). The oracles are the spec's literals (UPD-002's version
// chip, change list and install name; UPD-001's "Installed — restart
// to apply"; §10's non-blocking posture), the wire values themselves
// (rendered verbatim) and the mock store's facts — not the card's
// internals. The close-calls-cancel pins spy the facade seam (a spy
// records the call; the mock latch corroborates the in-flight arm).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import AboutDialog from './AboutDialog.vue'
import { resetSessionInstallFact } from './AboutUpdateCard.vue'
import type { AppDialogs } from '../ui/app-dialogs'
import { useDialog } from '../ui/useDialog'
import { i18n } from '../../i18n'
import { ipc } from '../../ipc'
import type {
  UpdateCheckOutcomeWire,
  UpdateInstallOutcomeWire,
  UpdateStartupStatusWire,
} from '../../ipc/contract'
import {
  mockState,
  resetMockState,
  setMockStartupUpdateStatus,
  setMockUpdateCheckVerdict,
} from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'

/** A small pinned world (the card's flows read no fixture data, but
 * the sync store's load-on-open reads the projects list). */
const PROFILE: FixtureProfile = {
  seed: 29,
  projects: 2,
  instructions: 1,
  headings: 0,
  assignments: 0,
  archivedProjects: 0,
  variantsPerInstruction: 1,
  exclusions: 0,
}

const mounted: VueWrapper[] = []

/** Mounts the About window open over a FRESH Pinia (the card reads the
 * sync store; a test may pass its own warmed store). The opening is
 * bare by default (D-326 reading 1: the window reads its own
 * `app_info`; the card reads none of the window's facts); `startCheck`
 * stages the T-209 opening intent — the payload's `startCheck` member,
 * the window's forwarding of it is part of the pin. */
const mountWindow = (
  pinia: ReturnType<typeof createPinia> = createPinia(),
  startCheck = false,
): VueWrapper => {
  const dialog = useDialog<
    AppDialogs['help.about']['payload'],
    AppDialogs['help.about']['result']
  >()
  dialog.show(startCheck ? { startCheck: true } : {})
  const wrapper = mount(AboutDialog, {
    props: { dialog },
    global: { plugins: [i18n, pinia] },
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
  // The session install fact is module state (the card's registry
  // idiom): a fresh test is a fresh session.
  resetSessionInstallFact()
  resetMockState(PROFILE)
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

/** A real click (the native form-dialog submission needs one). */
const click = (wrapper: VueWrapper, selector: string): void => {
  const el = wrapper.find(selector).element
  if (!(el instanceof HTMLButtonElement)) throw new Error(`no button at ${selector}`)
  el.click()
}

const checkButtonOf = (wrapper: VueWrapper): HTMLButtonElement =>
  wrapper.find('.about-update > button').element as HTMLButtonElement

const installButtonOf = (wrapper: VueWrapper): HTMLButtonElement =>
  wrapper.find('.about-install button').element as HTMLButtonElement

const liveAreaOf = (wrapper: VueWrapper): string => wrapper.find('.about-check-result').text()

const errorRegionOf = (wrapper: VueWrapper): DOMWrapper<Element> => wrapper.find('.modal-error')

/** The card's confirmation is open (found among the stacked dialogs by
 * its title; About's own dialog carries a different h2). */
const confirmOpen = (wrapper: VueWrapper): boolean =>
  wrapper.findAll('dialog').some((node) => node.find('h2').text() === 'Install update')

/** The open install confirmation (the card's own ConfirmDialog; the
 * About window's h2 reads "About", the confirm's "Install update"). */
const confirmOf = (wrapper: VueWrapper): DOMWrapper<HTMLDialogElement> => {
  const confirm = wrapper
    .findAll('dialog')
    .find((node) => node.find('h2').text() === 'Install update')
  if (confirm === undefined) throw new Error('the install confirmation is not open')
  return confirm
}

/** The staged available verdict (UPD-002's render source). */
const AVAILABLE = {
  available: true,
  current_version: '0.1.0',
  version: '0.2.0',
  notes:
    'Scheme B keeps BOM and line breaks\n  the padded second line keeps its indent\nBackup retention editing in Settings',
} as const

/** Sets the startup verdict so the card mounts straight into its
 * at-rest rendering (UPD-001's no-second-request read). */
const stageStartup = (
  status: 'notStarted' | 'checking' | 'disabled' | 'cancelled' | 'completed' | 'failed',
): void => {
  setMockStartupUpdateStatus(
    status === 'completed'
      ? { status: 'completed', result: AVAILABLE }
      : status === 'failed'
        ? {
            status: 'failed',
            error: {
              code: 'E_UPDATE_FAILED',
              message_key: 'errors.update_failed',
              params: {},
              details: null,
            },
          }
        : { status },
  )
}

describe('AboutUpdateCard at-rest states (UPD-001: the startup verdict renders without another request)', () => {
  it('notStarted renders the never-checked line', async () => {
    stageStartup('notStarted')
    const wrapper = mountWindow()
    await settleUntil(() => liveAreaOf(wrapper).includes('Last check: never'))
    expect(liveAreaOf(wrapper)).toContain('Last check: never')
  })

  it('disabled renders the settings-off line', async () => {
    stageStartup('disabled')
    const wrapper = mountWindow()
    await settleUntil(() => liveAreaOf(wrapper).includes('turned off in Settings'))
    expect(liveAreaOf(wrapper)).toContain('Update checks at startup are turned off in Settings.')
  })

  it('cancelled renders the cancelled line', async () => {
    stageStartup('cancelled')
    const wrapper = mountWindow()
    await settleUntil(() => liveAreaOf(wrapper).includes('was cancelled'))
    expect(liveAreaOf(wrapper)).toContain('The last check was cancelled — no result.')
  })

  it('checking renders the checking line', async () => {
    stageStartup('checking')
    const wrapper = mountWindow()
    await settleUntil(() => liveAreaOf(wrapper).includes('Checking for updates'))
    expect(liveAreaOf(wrapper)).toContain('Checking for updates…')
  })

  it('a failed startup verdict renders the §10 envelope in the region and keeps the card usable', async () => {
    stageStartup('failed')
    const wrapper = mountWindow()
    await settleUntil(() => errorRegionOf(wrapper).exists())
    // The §10 envelope: the catalog title and the retry action line.
    expect(errorRegionOf(wrapper).text()).toContain('The update check or installation failed')
    expect(errorRegionOf(wrapper).text()).toContain('Try again in a moment')
    // The card keeps working (§10: update not installed; work continues).
    expect(checkButtonOf(wrapper).disabled).toBe(false)
    expect(liveAreaOf(wrapper)).toContain('Last check: never')
  })

  it('the completed up-to-date verdict renders the current version verbatim', async () => {
    const wrapper = mountWindow()
    await settleUntil(() => liveAreaOf(wrapper).includes('latest version'))
    expect(liveAreaOf(wrapper)).toContain('You are on the latest version (0.1.0).')
  })

  it('the completed available verdict renders the chip, the verbatim change list and the install button', async () => {
    stageStartup('completed')
    const wrapper = mountWindow()
    await settleUntil(() => liveAreaOf(wrapper).includes('Update available'))
    // UPD-002's card, rendered from the wire verbatim (REL-002) — each
    // bullet BYTE-identical to its wire line, padding included (the
    // round-1 P3-5: the trim serves the emptiness test only; VTU's
    // text() trims, so the bytes come from raw textContent).
    expect(liveAreaOf(wrapper)).toContain('Update available: 0.2.0')
    const bullets = wrapper.findAll('.about-changes li')
    expect(bullets.map((li) => li.element.textContent ?? '')).toEqual([
      'Scheme B keeps BOM and line breaks',
      '  the padded second line keeps its indent',
      'Backup retention editing in Settings',
    ])
    expect(installButtonOf(wrapper).textContent?.trim()).toBe('Download and install')
  })
})

describe('AboutUpdateCard check flow (UPD-001: the button re-asks the feed)', () => {
  it('a completed check installs the verdict verbatim', async () => {
    setMockUpdateCheckVerdict(AVAILABLE)
    const wrapper = mountWindow()
    await settleUntil(() => liveAreaOf(wrapper).includes('latest version'))
    click(wrapper, '.about-update > button')
    await settleUntil(() => liveAreaOf(wrapper).includes('Update available'))
    expect(liveAreaOf(wrapper)).toContain('Update available: 0.2.0')
    expect(wrapper.emitted('error')).toBeUndefined()
  })

  it('the check flight rests the button announced and flips its label', async () => {
    // The gate: the check parks until released — the rest is held
    // observable, and the guard pin has its window.
    let release!: (value: Awaited<ReturnType<typeof ipc.commands.updateCheck>>) => void
    const gate = new Promise<Awaited<ReturnType<typeof ipc.commands.updateCheck>>>((resolve) => {
      release = resolve
    })
    const checkSpy = vi.spyOn(ipc.commands, 'updateCheck').mockReturnValueOnce(gate)
    const wrapper = mountWindow()
    await settleUntil(() => liveAreaOf(wrapper).includes('latest version'))
    click(wrapper, '.about-update > button')
    // One microtask tick renders the flight while the check's
    // one-yield window keeps the promise pending (the demo's own flip,
    // app.js ~4959–4962). SINCE T-507/D-447 the rest is the ANNOUNCED
    // state, never the native disable: the `disabled` property stays
    // FALSE — the focusability fact per HTML (a disabled control is
    // barred from focus; happy-dom does not simulate the move, so the
    // property/attribute pair is the oracle) — while `aria-disabled`
    // announces the state and the dim class renders it (the T-433
    // pin shape; replanting the native :disabled reddens this).
    await nextTick()
    expect(checkButtonOf(wrapper).disabled).toBe(false)
    expect(checkButtonOf(wrapper).getAttribute('aria-disabled')).toBe('true')
    expect(checkButtonOf(wrapper).classList.contains('btn-resting')).toBe(true)
    expect(checkButtonOf(wrapper).textContent?.trim()).toBe('Checking…')
    // The guard pin: a forced second click during the held flight
    // sends nothing (the checkDisabled guard is the block the
    // announcement cannot carry).
    checkButtonOf(wrapper).click()
    await nextTick()
    expect(checkSpy).toHaveBeenCalledTimes(1)
    release({ outcome: 'cancelled' })
    await flushPromises()
    expect(checkSpy).toHaveBeenCalledTimes(1)
    await settleUntil(() => checkButtonOf(wrapper).getAttribute('aria-disabled') === null)
    expect(checkButtonOf(wrapper).classList.contains('btn-resting')).toBe(false)
    expect(checkButtonOf(wrapper).textContent?.trim()).toBe('Check for updates')
  })

  it('a cancelled check returns to the at-rest state with no error', async () => {
    const wrapper = mountWindow()
    await settleUntil(() => liveAreaOf(wrapper).includes('latest version'))
    click(wrapper, '.about-update > button')
    // The cancel lands inside the mock's one-yield window (D-254: the
    // protocol state — never an error, never a false verdict).
    await ipc.commands.updateCancel()
    await settleUntil(() => checkButtonOf(wrapper).getAttribute('aria-disabled') === null)
    expect(errorRegionOf(wrapper).exists()).toBe(false)
    expect(wrapper.emitted('error')).toBeUndefined()
    // The at-rest state stands: the startup verdict, not a fake result.
    expect(liveAreaOf(wrapper)).toContain('You are on the latest version (0.1.0).')
  })

  it('a failed check renders the envelope in the region and the card keeps working', async () => {
    mockState().updateCheckFails = true
    const wrapper = mountWindow()
    await settleUntil(() => liveAreaOf(wrapper).includes('latest version'))
    click(wrapper, '.about-update > button')
    await settleUntil(() => errorRegionOf(wrapper).exists())
    expect(errorRegionOf(wrapper).text()).toContain('The update check or installation failed')
    // Non-blocking: the button is live again, the at-rest line stands.
    expect(checkButtonOf(wrapper).disabled).toBe(false)
    expect(liveAreaOf(wrapper)).toContain('You are on the latest version (0.1.0).')
    // A fresh attempt clears the region and succeeds (work continues).
    mockState().updateCheckFails = false
    click(wrapper, '.about-update > button')
    await settleUntil(() => !errorRegionOf(wrapper).exists())
    expect(errorRegionOf(wrapper).exists()).toBe(false)
  })
})

describe('AboutUpdateCard: the T-209 opening intent (the scripted immediate click)', () => {
  it('mounting with the startCheck intent dials update_check once and lands the verdict — no click', async () => {
    setMockUpdateCheckVerdict(AVAILABLE)
    const checkSpy = vi.spyOn(ipc.commands, 'updateCheck')
    const wrapper = mountWindow(createPinia(), true)
    // The intent is the payload's member — the window forwards it and
    // the card runs its OWN check flow at mount (the generation
    // counter's documented overlap): the driven verdict lands as the
    // checked state, the available render, without any click.
    await settleUntil(() => liveAreaOf(wrapper).includes('Update available'))
    expect(checkSpy).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.about-chip-update').text()).toBe('Update available: 0.2.0')
  })

  it('the bare mount dials no check — the at-rest read only', async () => {
    const checkSpy = vi.spyOn(ipc.commands, 'updateCheck')
    const wrapper = mountWindow()
    await settleUntil(() => liveAreaOf(wrapper).includes('latest version'))
    expect(checkSpy).not.toHaveBeenCalled()
  })

  it('a failed check under the startCheck intent keeps the settled verdict at rest — the scripted click behaves like the settled button flow', async () => {
    // The round-1 P2-1: the value arm of the startup read lands
    // regardless of the generation, so the fold after the failed auto
    // check renders the VERDICT (the mock's settled up-to-date), not
    // the "Last check: never" of an unknown world — the same contract
    // the button flow pins for a click after a settled read.
    mockState().updateCheckFails = true
    const wrapper = mountWindow(createPinia(), true)
    await settleUntil(() => errorRegionOf(wrapper).exists())
    expect(liveAreaOf(wrapper)).toContain('You are on the latest version (0.1.0).')
    expect(errorRegionOf(wrapper).text()).toContain('The update check or installation failed')
    // Non-blocking: the button stays live (work continues, §10).
    expect(checkButtonOf(wrapper).disabled).toBe(false)
  })

  it('closing after the startCheck flow settles dials no update_cancel — the card knows its check settled', async () => {
    // The round-1 P2-1's second half: with the value arm landing, the
    // settled auto check leaves the card real knowledge (the verdict
    // is in, no startup check is live) — the close seam must not pay
    // the unknown arm's idempotent no-op on every autoCheck close.
    const cancelSpy = vi.spyOn(ipc.commands, 'updateCancel')
    const wrapper = mountWindow(createPinia(), true)
    await settleUntil(() => liveAreaOf(wrapper).includes('latest version'))
    wrapper.unmount()
    expect(cancelSpy).not.toHaveBeenCalled()
  })

  it('a stale startup FAILED verdict does not lift its envelope over a newer check intent', async () => {
    // The round-2 P2-1: the failed literal's ENVELOPE arm stays
    // generation-gated (the region's latest-wins rule) while the value
    // arm lands ungated — a startup failure read that settles after
    // the scripted (or same-tick manual) check began must not render
    // beside the fresh verdict. The unstaged check settles the mock's
    // up-to-date fact: the area folds from "Last check: never" (the
    // failed startup at rest) to the verdict, and the region stays
    // clean — the stale failure story never renders.
    stageStartup('failed')
    const wrapper = mountWindow(createPinia(), true)
    await settleUntil(() => liveAreaOf(wrapper).includes('latest version'))
    expect(liveAreaOf(wrapper)).toContain('You are on the latest version (0.1.0).')
    expect(errorRegionOf(wrapper).exists()).toBe(false)
  })
})

describe('AboutUpdateCard install flow (UPD-003: confirmation before anything starts)', () => {
  beforeEach(() => {
    stageStartup('completed')
  })

  it('the handshake pins the D-245 order: updateInstall(null) first, then true on confirm', async () => {
    mockState().installFindsUpdate = true
    const installSpy = vi.spyOn(ipc.commands, 'updateInstall')
    const wrapper = mountWindow()
    await settleUntil(() => liveAreaOf(wrapper).includes('Update available'))
    click(wrapper, '.about-install button')
    // The FIRST call is the unconfirmed one (D-245: the wire answers
    // needsConfirmation and the UI shows its confirmation ON THAT
    // ANSWER — the round-1 P2-1: the order and the arguments are the
    // contract, not a local two-step).
    await settleUntil(() => confirmOpen(wrapper))
    expect(installSpy).toHaveBeenCalledTimes(1)
    expect(installSpy).toHaveBeenNthCalledWith(1, null)
    const confirm = confirmOf(wrapper).find('button[value="confirm"]').element
    if (!(confirm instanceof HTMLButtonElement)) throw new Error('no confirm button')
    confirm.click()
    await settleUntil(() => liveAreaOf(wrapper).includes('restart to apply'))
    expect(installSpy).toHaveBeenCalledTimes(2)
    expect(installSpy).toHaveBeenNthCalledWith(2, true)
  })

  it('the install intent opens the shared confirmation and starts nothing', async () => {
    const wrapper = mountWindow()
    await settleUntil(() => liveAreaOf(wrapper).includes('Update available'))
    click(wrapper, '.about-install button')
    await settleUntil(() => confirmOpen(wrapper))
    // The confirmation names the offered version (UPD-002's card).
    expect(confirmOf(wrapper).text()).toContain('Version 0.2.0 will be downloaded')
    // Nothing started: the mock's protocol answered needsConfirmation,
    // the feed fact is untouched, the card still shows the offer.
    expect(mockState().installFindsUpdate).toBe(false)
    expect(liveAreaOf(wrapper)).toContain('Update available: 0.2.0')
  })

  it('declining the confirmation installs nothing and keeps the offer', async () => {
    const wrapper = mountWindow()
    await settleUntil(() => liveAreaOf(wrapper).includes('Update available'))
    click(wrapper, '.about-install button')
    await settleUntil(() => confirmOpen(wrapper))
    const cancel = confirmOf(wrapper).find('button[value="cancel"]').element
    if (!(cancel instanceof HTMLButtonElement)) throw new Error('no cancel button')
    cancel.click()
    await settleUntil(() => wrapper.findAll('dialog').length === 1)
    // The offer stays, no installed line, no error.
    expect(liveAreaOf(wrapper)).toContain('Update available: 0.2.0')
    expect(liveAreaOf(wrapper)).not.toContain('restart to apply')
    expect(errorRegionOf(wrapper).exists()).toBe(false)
  })

  it('a confirmed install on a finding feed shows the installed line (UPD-001)', async () => {
    mockState().installFindsUpdate = true
    const wrapper = mountWindow()
    await settleUntil(() => liveAreaOf(wrapper).includes('Update available'))
    click(wrapper, '.about-install button')
    await settleUntil(() => confirmOpen(wrapper))
    const confirm = confirmOf(wrapper).find('button[value="confirm"]').element
    if (!(confirm instanceof HTMLButtonElement)) throw new Error('no confirm button')
    confirm.click()
    await settleUntil(() => liveAreaOf(wrapper).includes('restart to apply'))
    expect(liveAreaOf(wrapper)).toContain('Installed')
    expect(liveAreaOf(wrapper)).toContain('restart to apply')
    expect(wrapper.find('.about-install').exists()).toBe(false)
    expect(wrapper.emitted('error')).toBeUndefined()
  })

  it('a confirmed install on a settled feed folds to the up-to-date state keeping the current version', async () => {
    const wrapper = mountWindow()
    await settleUntil(() => liveAreaOf(wrapper).includes('Update available'))
    click(wrapper, '.about-install button')
    await settleUntil(() => confirmOpen(wrapper))
    const confirm = confirmOf(wrapper).find('button[value="confirm"]').element
    if (!(confirm instanceof HTMLButtonElement)) throw new Error('no confirm button')
    confirm.click()
    await settleUntil(() => liveAreaOf(wrapper).includes('latest version'))
    // The stale card's honest fold: no success claimed, the running
    // version kept (the wire's one-source field, re-composed — D-319
    // reading 7).
    expect(liveAreaOf(wrapper)).toContain('You are on the latest version (0.1.0).')
    expect(errorRegionOf(wrapper).exists()).toBe(false)
  })

  it('a failed confirmed install renders the envelope and keeps the offer for a retry', async () => {
    mockState().updateInstallFails = true
    const wrapper = mountWindow()
    await settleUntil(() => liveAreaOf(wrapper).includes('Update available'))
    click(wrapper, '.about-install button')
    await settleUntil(() => confirmOpen(wrapper))
    const confirm = confirmOf(wrapper).find('button[value="confirm"]').element
    if (!(confirm instanceof HTMLButtonElement)) throw new Error('no confirm button')
    confirm.click()
    await settleUntil(() => errorRegionOf(wrapper).exists())
    expect(errorRegionOf(wrapper).text()).toContain('The update check or installation failed')
    // §10's posture: the offer survives, the button is live again.
    expect(liveAreaOf(wrapper)).toContain('Update available: 0.2.0')
    expect(installButtonOf(wrapper).disabled).toBe(false)
  })

  it('a declined offer can be re-opened in the same window session (the result reset)', async () => {
    const wrapper = mountWindow()
    await settleUntil(() => liveAreaOf(wrapper).includes('Update available'))
    click(wrapper, '.about-install button')
    await settleUntil(() => confirmOpen(wrapper))
    const cancel = confirmOf(wrapper).find('button[value="cancel"]').element
    if (!(cancel instanceof HTMLButtonElement)) throw new Error('no cancel button')
    cancel.click()
    await settleUntil(() => wrapper.findAll('dialog').length === 1)
    // The D-299 lesson: the second intent re-opens the confirmation
    // (a show() resets the dialog result; the verdict watch never sees
    // the reset null as a verdict).
    click(wrapper, '.about-install button')
    await settleUntil(() => confirmOpen(wrapper))
    expect(confirmOf(wrapper).text()).toContain('Version 0.2.0 will be downloaded')
  })

  it('a double-click sends ONE unconfirmed call (the intent latch)', async () => {
    // The round-1 P3-3: the intent latch holds across the round trip —
    // a second click while the first call runs sends nothing.
    const installSpy = vi
      .spyOn(ipc.commands, 'updateInstall')
      .mockImplementation((confirmed: boolean | null) => {
        if (confirmed !== true) {
          return new Promise<UpdateInstallOutcomeWire>(() => {}) // held in flight
        }
        return Promise.resolve({ outcome: 'installed' })
      })
    const wrapper = mountWindow()
    await settleUntil(() => liveAreaOf(wrapper).includes('Update available'))
    click(wrapper, '.about-install button')
    click(wrapper, '.about-install button')
    click(wrapper, '.about-install button')
    await flushPromises()
    expect(installSpy).toHaveBeenCalledTimes(1)
    expect(installSpy).toHaveBeenCalledWith(null)
    wrapper.unmount()
  })

  it('an expired intent bails quietly: the answer lands after a check flight took the offer away', async () => {
    // The round-1 P3-3's throw arm: the unconfirmed call resolves
    // needsConfirmation while the card is in the CHECKING phase (the
    // user pressed Check meanwhile) — the intent is expired: no
    // confirmation opens, nothing throws, the check's verdict stands.
    // BOTH flights are held by spies so the overlap is deterministic.
    let releaseNull: ((answer: UpdateInstallOutcomeWire) => void) | undefined
    let releaseCheck: ((answer: UpdateCheckOutcomeWire) => void) | undefined
    const installSpy = vi
      .spyOn(ipc.commands, 'updateInstall')
      .mockImplementation((confirmed: boolean | null) => {
        if (confirmed !== true) {
          return new Promise<UpdateInstallOutcomeWire>((resolve) => {
            releaseNull = resolve
          })
        }
        return Promise.resolve({ outcome: 'installed' })
      })
    vi.spyOn(ipc.commands, 'updateCheck').mockImplementation(
      () =>
        new Promise<UpdateCheckOutcomeWire>((resolve) => {
          releaseCheck = resolve
        }),
    )
    // The check's own answer carries the release, so the post-check
    // card is the offer again (the intent already expired by then).
    const wrapper = mountWindow()
    await settleUntil(() => liveAreaOf(wrapper).includes('Update available'))
    click(wrapper, '.about-install button')
    await flushPromises()
    // The check flight starts and HOLDS while the unconfirmed call is
    // still held too.
    click(wrapper, '.about-update > button')
    await nextTick()
    expect(liveAreaOf(wrapper)).toContain('Checking for updates')
    // The install answer lands while the card shows the checking
    // flight: the intent is expired — nobody is asked.
    if (releaseNull === undefined) throw new Error('the unconfirmed call never started')
    releaseNull({ outcome: 'needsConfirmation' })
    await flushPromises()
    expect(confirmOpen(wrapper)).toBe(false)
    expect(installSpy).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('error')).toBeUndefined()
    // The check completes normally; its verdict is the offer again.
    if (releaseCheck === undefined) throw new Error('the check call never started')
    releaseCheck({ outcome: 'completed', result: AVAILABLE })
    await settleUntil(() => liveAreaOf(wrapper).includes('Update available'))
    expect(confirmOpen(wrapper)).toBe(false)
    expect(errorRegionOf(wrapper).exists()).toBe(false)
    wrapper.unmount()
  })

  it('the installed line survives closing and reopening About (the session fact)', async () => {
    // UPD-001's "After an install, About shows 'Installed — restart to
    // apply'": the fact is the card MODULE's (round-1 P2-3) — the
    // reopened window renders it, not the stale offer.
    mockState().installFindsUpdate = true
    const first = mountWindow()
    await settleUntil(() => liveAreaOf(first).includes('Update available'))
    click(first, '.about-install button')
    await settleUntil(() => confirmOpen(first))
    const confirm = confirmOf(first).find('button[value="confirm"]').element
    if (!(confirm instanceof HTMLButtonElement)) throw new Error('no confirm button')
    confirm.click()
    await settleUntil(() => liveAreaOf(first).includes('restart to apply'))
    first.unmount()
    // The reopen: a fresh window, the same session.
    const second = mountWindow()
    await settleUntil(() => liveAreaOf(second).includes('restart to apply'))
    expect(liveAreaOf(second)).toContain('Installed')
    expect(second.find('.about-install').exists()).toBe(false)
    second.unmount()
  })
})

describe('AboutUpdateCard sync gate (UPD-003/UPD-006 — the AC)', () => {
  it('the install button is INACTIVE while a sync is running', async () => {
    stageStartup('completed')
    mockState().syncing = true
    const wrapper = mountWindow()
    // The store's read-on-open folds is_running: the button rests.
    await settleUntil(() => installButtonOf(wrapper).disabled)
    expect(installButtonOf(wrapper).disabled).toBe(true)
    expect(liveAreaOf(wrapper)).toContain('Not available during a sync')
    // The CHECK is not gated (UPD-003 gates installing only).
    expect(checkButtonOf(wrapper).disabled).toBe(false)
  })

  it('the install button is active on a settled idle read', async () => {
    stageStartup('completed')
    const wrapper = mountWindow()
    await settleUntil(() => liveAreaOf(wrapper).includes('Update available'))
    expect(installButtonOf(wrapper).disabled).toBe(false)
  })
})

describe('AboutUpdateCard close-calls-cancel (UPD-001, D-254)', () => {
  it('closing while the check flow is in flight calls update_cancel once', async () => {
    const cancelSpy = vi.spyOn(ipc.commands, 'updateCancel')
    const wrapper = mountWindow()
    await settleUntil(() => liveAreaOf(wrapper).includes('latest version'))
    click(wrapper, '.about-update > button')
    wrapper.unmount()
    expect(cancelSpy).toHaveBeenCalledTimes(1)
    // The mock's latch corroborates the in-flight arm: the cancel
    // landed inside the live window (the finally resets it once the
    // check settles; the spy call is the contract oracle).
    await flushPromises()
    expect(cancelSpy).toHaveBeenCalledTimes(1)
  })

  it('closing while a startup check was live at mount calls update_cancel', async () => {
    stageStartup('checking')
    const cancelSpy = vi.spyOn(ipc.commands, 'updateCancel')
    const wrapper = mountWindow()
    await settleUntil(() => liveAreaOf(wrapper).includes('Checking for updates'))
    wrapper.unmount()
    expect(cancelSpy).toHaveBeenCalledTimes(1)
  })

  it('closing an idle window does not call update_cancel', async () => {
    const cancelSpy = vi.spyOn(ipc.commands, 'updateCancel')
    const wrapper = mountWindow()
    await settleUntil(() => liveAreaOf(wrapper).includes('latest version'))
    wrapper.unmount()
    expect(cancelSpy).not.toHaveBeenCalled()
  })

  it('closing while the mount read has NOT settled calls update_cancel (the unknown arm)', async () => {
    // The round-1 P3-6: the read is in flight (startup still null) — a
    // startup check may be live behind it; the idempotent no-op is the
    // honest cost of the unknown.
    const cancelSpy = vi.spyOn(ipc.commands, 'updateCancel')
    const wrapper = mountWindow()
    wrapper.unmount()
    expect(cancelSpy).toHaveBeenCalledTimes(1)
  })

  it('closing while the confirmed install is in flight does NOT call update_cancel', async () => {
    stageStartup('completed')
    mockState().installFindsUpdate = true
    const cancelSpy = vi.spyOn(ipc.commands, 'updateCancel')
    // The confirmed call is HELD in flight (the round-1 P2-2 fix: the
    // previous shape unmounted before the pre-flush watcher fired, so
    // no install was ever running): the spy answers the unconfirmed
    // handshake normally and holds the confirmed call.
    const installSpy = vi
      .spyOn(ipc.commands, 'updateInstall')
      .mockImplementation((confirmed: boolean | null) =>
        confirmed === true
          ? new Promise<UpdateInstallOutcomeWire>(() => {}) // held in flight
          : Promise.resolve({ outcome: 'needsConfirmation' }),
      )
    const wrapper = mountWindow()
    await settleUntil(() => liveAreaOf(wrapper).includes('Update available'))
    click(wrapper, '.about-install button')
    await settleUntil(() => confirmOpen(wrapper))
    const confirm = confirmOf(wrapper).find('button[value="confirm"]').element
    if (!(confirm instanceof HTMLButtonElement)) throw new Error('no confirm button')
    confirm.click()
    // The flush lets the verdict watcher start the confirmed call; the
    // installing state is the flight's observable (the held promise
    // keeps it there).
    await flushPromises()
    await settleUntil(() => (installButtonOf(wrapper).textContent ?? '').includes('Installing'))
    // The in-flight rest is the announced state (T-507/D-447): the
    // flight latch holds the button focusable (`disabled` stays
    // FALSE, `aria-disabled` announces, the dim class renders) — the
    // startInstall guard is the block.
    expect(installButtonOf(wrapper).disabled).toBe(false)
    expect(installButtonOf(wrapper).getAttribute('aria-disabled')).toBe('true')
    expect(installButtonOf(wrapper).classList.contains('btn-resting')).toBe(true)
    // The guard pin: a forced second click during the held confirmed
    // call re-sends nothing (installIntentLive plus the latch); the
    // count stands at the handshake + the one confirmed call.
    installButtonOf(wrapper).click()
    await flushPromises()
    expect(installSpy).toHaveBeenCalledTimes(2)
    wrapper.unmount()
    await flushPromises()
    expect(cancelSpy).not.toHaveBeenCalled()
  })
})

describe('AboutUpdateCard edges (the review round 1 audit)', () => {
  it('a lying available verdict (no version) throws loudly instead of rendering an empty chip', async () => {
    // The wire guarantees version-when-available (bindings.ts:5250–5252);
    // a verdict that lies is a mapper-grade contract bug. The lying
    // verdict arrives through the mount read, so the throw happens in
    // the re-render job — the app-level errorHandler records it (Vue
    // reports effect errors there, not through mount's return).
    setMockStartupUpdateStatus({
      status: 'completed',
      result: { available: true, current_version: '0.1.0', version: null, notes: null },
    })
    const errors: unknown[] = []
    const dialog = useDialog<
      AppDialogs['help.about']['payload'],
      AppDialogs['help.about']['result']
    >()
    dialog.show({})
    const wrapper = mount(AboutDialog, {
      props: { dialog },
      global: {
        plugins: [i18n, createPinia()],
        config: { errorHandler: (err: unknown) => errors.push(err) },
      },
      attachTo: document.body,
    })
    mounted.push(wrapper)
    await flushPromises()
    expect(
      errors.some(
        (err) =>
          err instanceof Error && /available update verdict without a version/.test(err.message),
      ),
    ).toBe(true)
    // The empty chip never rendered.
    expect(wrapper.text()).not.toContain('Update available:')
  })

  it('a non-envelope rejection marks nothing (the quiet wiring-bug posture)', async () => {
    // The facade guard's recorded rule: a rejection that is not the
    // §7.10 envelope is a wiring bug, not a presentable error — the
    // card keeps the at-rest line, the region stays empty.
    vi.spyOn(ipc.commands, 'updateStartupStatus').mockRejectedValueOnce(
      new Error('a wiring bug, not an envelope'),
    )
    const wrapper = mountWindow()
    await flushPromises()
    expect(errorRegionOf(wrapper).exists()).toBe(false)
    expect(wrapper.emitted('error')).toBeUndefined()
    expect(liveAreaOf(wrapper)).toContain('Last check: never')
  })

  it('the sync gate refreshes a STALE warm store: a run that started after the last load still rests the button', async () => {
    // The round-1 audit's gap: the AC pin mounts a fresh Pinia, so it
    // cannot prove the read-on-open refresh. Here the store is warm
    // from an idle world, a run starts afterwards, and the mount's own
    // sync.load() folds the new fact in.
    stageStartup('completed')
    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = mountWindow(pinia)
    await settleUntil(() => liveAreaOf(wrapper).includes('Update available'))
    expect(installButtonOf(wrapper).disabled).toBe(false)
    wrapper.unmount()
    // The run starts while no window is open (a stale warm store).
    mockState().syncing = true
    const reopened = mountWindow(pinia)
    await settleUntil(() => installButtonOf(reopened).disabled)
    expect(installButtonOf(reopened).disabled).toBe(true)
    reopened.unmount()
  })
})

describe('AboutUpdateCard stuck-checking resolution poll (T-436, D-392: the house polling idiom)', () => {
  /** The recorded ruling interval (D-392 reading 2): a house ruling
   * constant the tests advance by, not a card internal. */
  const POLL_MS = 1000

  /** Fake timers WITHOUT setImmediate: flushPromises rides the real
   * setImmediate macrotask, so the promise chains keep draining while
   * the intervals advance deterministically. */
  const usePollTimers = (): void => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  }

  afterEach(() => {
    vi.useRealTimers()
  })

  /** The §10 failed wire answer the overlap pins land (the mock's own
   * failed arm shape). */
  const FAILED_WIRE: UpdateStartupStatusWire = {
    status: 'failed',
    error: {
      code: 'E_UPDATE_FAILED',
      message_key: 'errors.update_failed',
      params: {},
      details: null,
    },
  }

  /** Parks every `update_startup_status` call on a promise the test
   * releases explicitly (the overlap pins drive the landing order);
   * the arrays hold one handle per call, in call order. */
  const holdStartupReads = (): {
    resolvers: Array<(status: UpdateStartupStatusWire) => void>
    rejecters: Array<(cause: unknown) => void>
    calls: () => number
  } => {
    const resolvers: Array<(status: UpdateStartupStatusWire) => void> = []
    const rejecters: Array<(cause: unknown) => void> = []
    const spy = vi.spyOn(ipc.commands, 'updateStartupStatus').mockImplementation(
      () =>
        new Promise<UpdateStartupStatusWire>((resolve, reject) => {
          resolvers.push(resolve)
          rejecters.push(reject)
        }),
    )
    return { resolvers, rejecters, calls: () => spy.mock.calls.length }
  }

  /** Parks the check flight on a promise the test releases with an
   * explicit outcome (the overlap pins overlap the tick with it). The
   * returned release is LATE-BOUND: the resolver does not exist until
   * the flight's call constructs the promise (the click), so the
   * release must forward to the current hold, never to a snapshot of
   * the pre-call no-op. */
  const holdUpdateCheck = (): ((outcome: UpdateCheckOutcomeWire) => void) => {
    let release: (outcome: UpdateCheckOutcomeWire) => void = () => {}
    vi.spyOn(ipc.commands, 'updateCheck').mockImplementation(
      () =>
        new Promise<UpdateCheckOutcomeWire>((resolve) => {
          release = resolve
        }),
    )
    return (outcome) => release(outcome)
  }

  it('a tick re-reads the startup status and applies the resolved verdict', async () => {
    usePollTimers()
    stageStartup('checking')
    const statusSpy = vi.spyOn(ipc.commands, 'updateStartupStatus')
    const wrapper = mountWindow()
    await flushPromises()
    expect(liveAreaOf(wrapper)).toContain('Checking for updates…')
    const readsAtRest = statusSpy.mock.calls.length
    // The interval is the ruling constant itself (D-392 reading 2):
    // 999 ms of clock is not yet a tick, the next millisecond is — a
    // card polling at any other cadence reddens here.
    await vi.advanceTimersByTimeAsync(POLL_MS - 1)
    expect(statusSpy.mock.calls.length).toBe(readsAtRest)
    await vi.advanceTimersByTimeAsync(1)
    expect(statusSpy.mock.calls.length).toBe(readsAtRest + 1)
    // The startup tail resolves while the line is shown; the next tick
    // must discover it (the re-read is the spy's oracle) and fold the
    // shown state to the verdict's own rendering.
    stageStartup('completed')
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(statusSpy.mock.calls.length).toBe(readsAtRest + 2)
    expect(liveAreaOf(wrapper)).toContain('Update available')
  })

  it('the resolve stops the poll (no further reads once the verdict landed)', async () => {
    usePollTimers()
    stageStartup('checking')
    const statusSpy = vi.spyOn(ipc.commands, 'updateStartupStatus')
    const wrapper = mountWindow()
    await flushPromises()
    expect(liveAreaOf(wrapper)).toContain('Checking for updates…')
    const readsAtRest = statusSpy.mock.calls.length
    stageStartup('completed')
    await vi.advanceTimersByTimeAsync(POLL_MS)
    const readsAfterResolve = statusSpy.mock.calls.length
    expect(readsAfterResolve).toBe(readsAtRest + 1)
    // The verdict folded the line; the idiom's region is gone — five
    // more intervals must produce not one re-read.
    await vi.advanceTimersByTimeAsync(POLL_MS * 5)
    expect(statusSpy.mock.calls.length).toBe(readsAfterResolve)
  })

  it('unmounting clears the timer (no reads after the window closes — the leak pin)', async () => {
    usePollTimers()
    stageStartup('checking')
    const statusSpy = vi.spyOn(ipc.commands, 'updateStartupStatus')
    const wrapper = mountWindow()
    await flushPromises()
    expect(liveAreaOf(wrapper)).toContain('Checking for updates…')
    wrapper.unmount()
    const readsAtClose = statusSpy.mock.calls.length
    // The timer died with the card: five intervals' worth of clock must
    // not dial the status read once.
    await vi.advanceTimersByTimeAsync(POLL_MS * 5)
    expect(statusSpy.mock.calls.length).toBe(readsAtClose)
  })

  it('a poll-resolved failed verdict lifts the §10 envelope and folds the line', async () => {
    usePollTimers()
    stageStartup('checking')
    const wrapper = mountWindow()
    await flushPromises()
    expect(liveAreaOf(wrapper)).toContain('Checking for updates…')
    stageStartup('failed')
    await vi.advanceTimersByTimeAsync(POLL_MS)
    // The at-rest arms table (D-319 reading 7): the line folds to
    // "Last check: never" and the §10 envelope renders where errors
    // render — the poll's discovery is the mount read's equal.
    expect(liveAreaOf(wrapper)).toContain('Last check: never')
    expect(errorRegionOf(wrapper).text()).toContain('The update check or installation failed')
  })

  it('a stale poll failure does not lift its envelope over a completed Check intent', async () => {
    usePollTimers()
    stageStartup('checking')
    const wrapper = mountWindow()
    await flushPromises()
    expect(liveAreaOf(wrapper)).toContain('Checking for updates…')
    // Hold the tick read in flight, then run the Check intent to its
    // settled verdict (the mock's up-to-date arm): the intent clears
    // the region at its start and its verdict owns the display.
    const held = holdStartupReads()
    await vi.advanceTimersByTimeAsync(POLL_MS)
    click(wrapper, '.about-update > button')
    await flushPromises()
    expect(errorRegionOf(wrapper).exists()).toBe(false)
    expect(liveAreaOf(wrapper)).toContain('on the latest version')
    // The stale failure lands AFTER the completed intent: the value
    // write still lands (the ungated arm) but the envelope lift is
    // gated by the at-rest landing (D-392 reading 6) — the region
    // stays clear and the settled verdict keeps the display.
    held.resolvers[0](FAILED_WIRE)
    await flushPromises()
    expect(errorRegionOf(wrapper).exists()).toBe(false)
    expect(liveAreaOf(wrapper)).toContain('on the latest version')
  })

  it('the button flight is outside the idiom (no poll reads while the intent owns the line)', async () => {
    usePollTimers()
    stageStartup('checking')
    const statusSpy = vi.spyOn(ipc.commands, 'updateStartupStatus')
    const wrapper = mountWindow()
    await flushPromises()
    expect(liveAreaOf(wrapper)).toContain('Checking for updates…')
    const readsAtRest = statusSpy.mock.calls.length
    // Hold the check flight open: the flight's own checking line is
    // its display, not the stuck at-rest one — the idiom's region is
    // gone the moment the intent starts (D-392 reading 3), so two full
    // intervals must produce not one poll read.
    const releaseCheck = holdUpdateCheck()
    click(wrapper, '.about-update > button')
    await flushPromises()
    await vi.advanceTimersByTimeAsync(POLL_MS * 2)
    expect(statusSpy.mock.calls.length).toBe(readsAtRest)
    // Fold the flight back (cancelled: no verdict claimed) — the
    // at-rest stuck line returns and re-arms the poll; the afterEach
    // unmount stops it.
    releaseCheck({ outcome: 'cancelled' })
    await flushPromises()
    expect(liveAreaOf(wrapper)).toContain('Checking for updates…')
  })

  it('the tick does not ride the generation counter (a cancelled intent folds, the landing tick failure lifts at rest)', async () => {
    usePollTimers()
    stageStartup('checking')
    const wrapper = mountWindow()
    await flushPromises()
    expect(liveAreaOf(wrapper)).toContain('Checking for updates…')
    // Hold the tick read, start the Check intent over it and cancel
    // it: the fold returns the card to the stuck at-rest line. The
    // tick read lands LAST — its failed verdict lifts the envelope
    // because the card is at rest at LANDING time (D-392 reading 6),
    // and the landing must not have disturbed the intent's answer
    // (reading 5: the poll never bumps the shared generation — a bump
    // would discard the cancelled outcome and hang the flight).
    const held = holdStartupReads()
    await vi.advanceTimersByTimeAsync(POLL_MS)
    const releaseCheck = holdUpdateCheck()
    click(wrapper, '.about-update > button')
    await flushPromises()
    releaseCheck({ outcome: 'cancelled' })
    await flushPromises()
    expect(liveAreaOf(wrapper)).toContain('Checking for updates…')
    held.resolvers[0](FAILED_WIRE)
    await flushPromises()
    // The at-rest landing: the line folds to "Last check: never" and
    // the §10 envelope lifts — a poll tick is the mount read's equal.
    expect(liveAreaOf(wrapper)).toContain('Last check: never')
    expect(errorRegionOf(wrapper).text()).toContain('The update check or installation failed')
  })

  it('a rejected tick read is quiet (the line stays, no envelope, the next tick retries)', async () => {
    usePollTimers()
    stageStartup('checking')
    const wrapper = mountWindow()
    await flushPromises()
    expect(liveAreaOf(wrapper)).toContain('Checking for updates…')
    // The tick read rejects (a transport stumble): the quiet posture
    // keeps the stuck line, lifts nothing, and the next interval dials
    // again (D-392 reading 7).
    const held = holdStartupReads()
    await vi.advanceTimersByTimeAsync(POLL_MS)
    held.rejecters[0](new Error('the read stumbled'))
    await flushPromises()
    expect(liveAreaOf(wrapper)).toContain('Checking for updates…')
    expect(errorRegionOf(wrapper).exists()).toBe(false)
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(held.calls()).toBe(2)
    // Settle the held retry (the afterEach unmount stops the timer; a
    // still-pending read may answer into the dead refs harmlessly).
    held.resolvers[1]({ status: 'checking' })
    await flushPromises()
  })

  it('an out-of-order stale tick cannot bury the newer verdict (the tick-local currency gate)', async () => {
    usePollTimers()
    stageStartup('checking')
    const wrapper = mountWindow()
    await flushPromises()
    expect(liveAreaOf(wrapper)).toContain('Checking for updates…')
    // setInterval fires regardless of a hung predecessor, so two reads
    // can be in flight; landing them NEWEST-FIRST must leave the newest
    // answer standing — the older read's late landing is dropped by the
    // tick-local counter (D-392 reading 5) and may not bury the verdict
    // or lift its envelope over it (the region's latest-wins rule).
    const held = holdStartupReads()
    await vi.advanceTimersByTimeAsync(POLL_MS)
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(held.calls()).toBe(2)
    held.resolvers[1]({ status: 'completed', result: AVAILABLE })
    await flushPromises()
    expect(liveAreaOf(wrapper)).toContain('Update available')
    held.resolvers[0](FAILED_WIRE)
    await flushPromises()
    // The stale landing is dropped: the verdict keeps the line, the
    // region stays clear, and — the timer having stopped with the
    // resolve — nothing else will repair it, so dropping is the repair.
    expect(liveAreaOf(wrapper)).toContain('Update available')
    expect(errorRegionOf(wrapper).exists()).toBe(false)
  })
})
