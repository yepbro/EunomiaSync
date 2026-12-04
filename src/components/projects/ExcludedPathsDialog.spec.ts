// The excluded-paths window's component pins (T-167, D-10, PRJ-013…018,
// UI-010, UI-002) — the card's acceptance: a component test of the
// removal over the mocks — WITHOUT the confirmation no command leaves;
// with it, `exclusion_remove` fires with THAT row's id; after the
// removal the focus stays inside the window. The row facts are the
// spec's literals (the path, the human-readable reason badge); the
// "Added <date>" stamp's date half is the date module's OWN answer
// (the T-481 formatter-answer oracle: formatDate over the same wire
// input the window formatted — a runner-locale swap moves both sides
// together, so the pin cannot redden, while a wrong row's date fails
// it). The other oracles are the spec's literals, the
// useDialog state, the REAL mock backend world (the happy-path pins
// drive the real `exclusionsList`/`exclusionRemove` — a spy only
// records the call, and the mock's store actually moves) and the
// demo's recorded behavior (app.js ~4346's focus rule). The refusal
// arms stage one rejection (or a store mutation) over the facade seam.
// Vitest runs against the mock IPC backend (vite.config.ts's env), so
// `ipc.commands` IS the mock here.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
import ExcludedPathsDialog from './ExcludedPathsDialog.vue'
import type { AppDialogs } from '../ui/app-dialogs'
import { useDialog, type Dialog } from '../ui/useDialog'
import { formatDate } from '../../date'
import { i18n } from '../../i18n'
import { ipc } from '../../ipc'
import { mockAppError } from '../../ipc/mock/errors'
import { mockState, resetMockState } from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'

/** A small pinned world: three exclusions — i=0/1 "removed_scanned",
 * i=2 "manual" (the generator's own every-third rule), distinct stamps
 * so the served order is the generation order (oldest first). */
const PROFILE: FixtureProfile = {
  seed: 13,
  projects: 2,
  instructions: 1,
  headings: 0,
  assignments: 0,
  archivedProjects: 0,
  variantsPerInstruction: 1,
  exclusions: 3,
}

type ExcludedDialog = Dialog<
  AppDialogs['projects.excluded']['payload'],
  AppDialogs['projects.excluded']['result']
>

const mounted: VueWrapper[] = []

/** Mounts the window open (the showcase's own posture): the void
 * payload — the window reads its own list on mount. */
const mountWindow = (): { wrapper: VueWrapper; dialog: ExcludedDialog } => {
  const dialog = useDialog<
    AppDialogs['projects.excluded']['payload'],
    AppDialogs['projects.excluded']['result']
  >()
  dialog.show()
  const wrapper = mount(ExcludedPathsDialog, {
    props: { dialog },
    global: { plugins: [i18n] },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return { wrapper, dialog }
}

/** Drains the macrotask queue until the predicate holds (the house
 * settle idiom): a settled answer IS the fetch's install. */
async function settleUntil(predicate: () => boolean): Promise<void> {
  for (let round = 0; round < 100; round += 1) {
    await flushPromises()
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error('the window did not settle within the drain bound')
}

beforeEach(() => {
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

const removeButtonOf = (wrapper: VueWrapper, index: number): HTMLButtonElement =>
  wrapper.findAll('.ex-remove')[index]?.element as HTMLButtonElement

const windowElement = (wrapper: VueWrapper): Element => wrapper.find('.excluded-dialog').element

/** The served rows, in the wire's own order — the test's oracle read
 * (the same read the window's mount makes); `created_at` rides along
 * as the "Added <date>" stamp's oracle input. */
const servedRows = async (): Promise<
  {
    id: string
    path: string
    reason: string
    created_at: string
  }[]
> =>
  (await ipc.commands.exclusionsList()).map((row) => ({
    id: row.id,
    path: row.path,
    reason: row.reason,
    created_at: row.created_at,
  }))

/** The open confirmation dialog (the window's h2 reads "Excluded
 * paths", the confirm's "Remove excluded path"). */
const confirmOf = (wrapper: VueWrapper): DOMWrapper<HTMLDialogElement> => {
  const confirm = wrapper
    .findAll('dialog')
    .find((node) => node.find('h2').text() === 'Remove excluded path')
  if (confirm === undefined) throw new Error('the confirmation dialog is not open')
  return confirm
}

describe('ExcludedPathsDialog row facts (PRJ-013…018: path, reason badge, date)', () => {
  it('renders the fixture rows oldest-first: the path verbatim, both badge wordings, the Added stamp', async () => {
    const served = await servedRows()
    expect(served).toHaveLength(3)

    const { wrapper } = mountWindow()
    await settleUntil(() => wrapper.findAll('.ex-remove').length === 3)

    const paths = wrapper.findAll('.scan-row-path').map((node) => node.text())
    expect(paths).toEqual([
      '/home/dev/src/excluded/old-prototype-0',
      '/home/dev/src/excluded/vendored-sdk-1',
      '/home/dev/src/excluded/legacy-mono-2',
    ])

    // The badge wording carries the meaning (PRJ-013…018's literal):
    // "Removed by archiving" for the scan-removal rows, "Added
    // manually" for the manual one — the two §6.2 members, worded by
    // the catalog, keyed by the stored reason.
    const badges = wrapper.findAll('.ex-reason').map((node) => node.text())
    expect(badges).toEqual(['Removed by archiving', 'Removed by archiving', 'Added manually'])

    // The "Added <date>" stamp: the catalog's static "Added " wrap
    // (the app's one i18n instance is pinned to 'en' — locale-
    // independent by construction) around the date module's OWN answer
    // for the same wire input (the T-481 formatter-answer oracle,
    // App.spec.ts's mirror-of-the-mapper shape): production formats
    // created_at under the system locale/zone, so a pinned literal or
    // the replaced ASCII regexes would redden under a runner-locale
    // swap — the mirror cannot, and the exact equality binds the date
    // to ITS row (a shifted or shared stamp fails, which the digit-
    // hunting regexes could not see).
    const metas = wrapper.findAll('.ar-meta').map((node) => node.text())
    expect(metas).toHaveLength(served.length)
    for (const [index, meta] of metas.entries()) {
      expect(meta).toBe(`Added ${formatDate(served[index]!.created_at)}`)
    }

    // The Remove button repeats the path for screen readers (the
    // demo's aria-label fact — identical visible labels).
    expect(removeButtonOf(wrapper, 0).getAttribute('aria-label')).toBe(
      'Remove /home/dev/src/excluded/old-prototype-0 from excluded paths',
    )
    // The badge tint supports the wording: the scan-removal rows carry
    // the enum-named modifier, the manual row the neutral chip look.
    const classes = wrapper.findAll('.ex-reason').map((node) => node.classes())
    expect(classes[0]).toContain('ex-reason--removed_scanned')
    expect(classes[2]).toContain('ex-reason--manual')
    expect(classes[2]).not.toContain('ex-reason--removed_scanned')
  })

  it('claims nothing before the read settles, then renders the served rows', async () => {
    // The mount fetch stalls behind a gate, then falls through to the
    // REAL mock (the gated-fetch idiom) — the settled answer is the
    // genuine list, not a test-built twin.
    const originalList = ipc.commands.exclusionsList
    let releaseFetch: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      releaseFetch = resolve
    })
    vi.spyOn(ipc.commands, 'exclusionsList').mockImplementationOnce(() =>
      gate.then(() => originalList()),
    )

    const { wrapper } = mountWindow()
    // The mount's first render: the fetch has not settled — the window
    // claims nothing yet: no rows, no empty sentence, no error.
    expect(wrapper.find('.ar-list').attributes('hidden')).toBeDefined()
    expect(wrapper.find('.hist-empty').attributes('hidden')).toBeDefined()
    expect(wrapper.find('.app-error').exists()).toBe(false)
    expect(wrapper.findAll('.ex-remove')).toHaveLength(0)

    releaseFetch?.()
    await settleUntil(() => wrapper.findAll('.ex-remove').length === 3)
    expect(wrapper.find('.ar-list').attributes('hidden')).toBeUndefined()
    expect(wrapper.find('.hist-empty').attributes('hidden')).toBeDefined()
  })

  it('shows the honest empty sentence over a settled, successful zero read', async () => {
    mockState().exclusions = []
    const { wrapper } = mountWindow()
    await settleUntil(() => wrapper.find('.hist-empty').isVisible())
    expect(wrapper.find('.hist-empty').text()).toBe('No excluded paths.')
    expect(wrapper.find('.ar-list').attributes('hidden')).toBeDefined()
  })

  it('renders the §7.10 refusal in the window region and keeps the empty claim hidden', async () => {
    vi.spyOn(ipc.commands, 'exclusionsList').mockRejectedValueOnce(
      mockAppError('E_VALIDATION', 'errors.validation', { field: 'id' }),
    )
    const { wrapper } = mountWindow()
    await settleUntil(() => wrapper.find('.app-error').exists())
    expect(wrapper.find('.app-error').text()).toContain('E_VALIDATION')
    // The failed read never claims the list is empty (the loadFailed
    // split — the FACT gates the claim).
    expect(wrapper.find('.hist-empty').isVisible()).toBe(false)
    expect(wrapper.findAll('.ex-remove')).toHaveLength(0)
  })

  it('marks nothing presentable over a non-envelope rejection', async () => {
    // The rejection is handled in the fetch's catch (the envelope test
    // above proves the handling machinery); THIS pin is the quiet
    // presentation — settle on the read having gone out, then drain
    // its rejection before asserting the silence (no DOM predicate can
    // mark "settled" here: the quiet posture renders nothing by
    // design).
    const list = vi
      .spyOn(ipc.commands, 'exclusionsList')
      .mockRejectedValueOnce(new Error('wiring bug'))
    const { wrapper } = mountWindow()
    await settleUntil(() => list.mock.calls.length === 1)
    await flushPromises()
    await flushPromises()
    await new Promise((resolve) => setTimeout(resolve, 0))
    // The quiet posture: no alert, no empty claim, no rows.
    expect(wrapper.find('.app-error').exists()).toBe(false)
    expect(wrapper.find('.hist-empty').isVisible()).toBe(false)
    expect(wrapper.findAll('.ex-remove')).toHaveLength(0)
  })

  it('foreign reason literals degrade to the raw spelling — never fabricated wording', async () => {
    // The mock's CHECK can never produce a foreign literal, so the
    // display's degrade arm (D-310 reading 4, the demo's
    // `?? x.reason`) is staged through one spy answer — the wire's own
    // row shape, only the reason literals outside the known pair. The
    // second row stages the round-2 P3-1 attack: a literal that NAMES
    // an Object.prototype member must degrade verbatim too, not walk
    // the prototype into a t() throw (the own-property guard).
    vi.spyOn(ipc.commands, 'exclusionsList').mockResolvedValueOnce([
      {
        id: '0195ae7e-8a10-7cc1-bc21-3f6d5a9e0ff0',
        path: '/home/dev/src/excluded/future-rule-9',
        path_key: '/home/dev/src/excluded/future-rule-9',
        reason: 'scan_blocked_later',
        created_at: '2026-11-05T12:00:00.000Z',
      },
      {
        id: '0195ae7e-8a10-7cc1-bc21-3f6d5a9e0ff1',
        path: '/home/dev/src/excluded/proto-named-10',
        path_key: '/home/dev/src/excluded/proto-named-10',
        reason: '__proto__',
        created_at: '2026-11-06T12:00:00.000Z',
      },
    ])
    const { wrapper } = mountWindow()
    await settleUntil(() => wrapper.findAll('.ex-remove').length === 2)
    const badges = wrapper.findAll('.ex-reason')
    expect(badges[0]?.text()).toBe('scan_blocked_later')
    expect(badges[0]?.classes()).toContain('ex-reason--scan_blocked_later')
    expect(badges[0]?.classes()).not.toContain('ex-reason--removed_scanned')
    expect(badges[1]?.text()).toBe('__proto__')
    expect(badges[1]?.classes()).toContain('ex-reason--__proto__')
  })
})

describe('ExcludedPathsDialog confirm gate (UI-010: nothing leaves without the confirmation)', () => {
  it('Remove opens the confirmation naming THAT row — and sends no command', async () => {
    const served = await servedRows()
    const remove = vi.spyOn(ipc.commands, 'exclusionRemove')
    const { wrapper } = mountWindow()
    await settleUntil(() => wrapper.findAll('.ex-remove').length === 3)

    // The SECOND row's Remove: the confirmation must name its path (a
    // rows[0] hardcode would name old-prototype and pass nothing here).
    removeButtonOf(wrapper, 1).click()
    await flushPromises()

    expect(wrapper.find('button[value="remove"]').exists()).toBe(true)
    expect(confirmOf(wrapper).find('.modal-text').text()).toContain(`"${served[1]!.path}"`)
    expect(remove).not.toHaveBeenCalled()
    // All three rows are still there.
    expect(wrapper.findAll('.ex-remove')).toHaveLength(3)
  })

  it('a cancel keeps the list and sends nothing', async () => {
    const served = await servedRows()
    const remove = vi.spyOn(ipc.commands, 'exclusionRemove')
    const { wrapper, dialog } = mountWindow()
    await settleUntil(() => wrapper.findAll('.ex-remove').length === 3)

    removeButtonOf(wrapper, 0).click()
    await flushPromises()
    click(wrapper, 'button[value="cancel"]')
    await flushPromises()

    expect(remove).not.toHaveBeenCalled()
    expect(wrapper.find('button[value="remove"]').exists()).toBe(false)
    expect(dialog.open).toBe(true)
    expect(wrapper.findAll('.ex-remove')).toHaveLength(3)
    expect((await servedRows()).map((row) => row.id)).toEqual(served.map((row) => row.id))
  })

  it("Esc in the confirmation sends nothing and keeps the window's rows", async () => {
    const remove = vi.spyOn(ipc.commands, 'exclusionRemove')
    const { wrapper, dialog } = mountWindow()
    await settleUntil(() => wrapper.findAll('.ex-remove').length === 3)

    // The explicit focus is the real user path (the D-299 round-0
    // lesson — trigger()/click() do not reliably focus); clicking the
    // focused button makes it the confirm's opener, so the Esc close
    // restores it (the pinned expectation below).
    removeButtonOf(wrapper, 0).focus()
    removeButtonOf(wrapper, 0).click()
    await flushPromises()
    // A real Escape keydown (it bubbles to BaseModal's document-level
    // capture listener; the confirm is topmost, so it takes the key).
    const target = document.activeElement ?? document.body
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()

    expect(remove).not.toHaveBeenCalled()
    expect(wrapper.find('button[value="remove"]').exists()).toBe(false)
    expect(dialog.open).toBe(true)
    expect(wrapper.findAll('.ex-remove')).toHaveLength(3)
    expect(document.activeElement).toBe(removeButtonOf(wrapper, 0))
  })
})

describe('ExcludedPathsDialog removal results (the acceptance: the command, the re-read, the focus)', () => {
  it('a confirmed removal calls exclusion_remove with THAT row id and the re-read serves the list minus the row', async () => {
    const served = await servedRows()
    const remove = vi.spyOn(ipc.commands, 'exclusionRemove')
    const list = vi.spyOn(ipc.commands, 'exclusionsList')
    const { wrapper } = mountWindow()
    await settleUntil(() => wrapper.findAll('.ex-remove').length === 3)
    const callsAfterLoad = list.mock.calls.length

    // The MIDDLE row's intent: the command must address the second
    // row's id — a first-row hardcode would pass nothing here.
    removeButtonOf(wrapper, 1).focus()
    expect(document.activeElement).toBe(removeButtonOf(wrapper, 1))
    removeButtonOf(wrapper, 1).click()
    await flushPromises()
    click(wrapper, 'button[value="remove"]')
    await settleUntil(() => wrapper.findAll('.ex-remove').length === 2)

    // The command went out once, addressed by the captured id.
    expect(remove).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledWith(served[1]!.id)
    // The removal's confirmation is the RE-READ (D-310 reading 2): the
    // window asked the wire again — one mount read plus this one.
    expect(list.mock.calls.length).toBe(callsAfterLoad + 1)
    // The real mock world moved, and the window shows the SERVED
    // truth: the middle row gone, the other two in the wire's order.
    expect((await servedRows()).map((row) => row.id)).toEqual([served[0]!.id, served[2]!.id])
    expect(wrapper.findAll('.scan-row-path').map((node) => node.text())).toEqual([
      served[0]!.path,
      served[2]!.path,
    ])
  })

  it('after the removal the focus sits on the row now at the removed index (the demo rule)', async () => {
    const served = await servedRows()
    const { wrapper } = mountWindow()
    await settleUntil(() => wrapper.findAll('.ex-remove').length === 3)

    removeButtonOf(wrapper, 1).focus()
    removeButtonOf(wrapper, 1).click()
    await flushPromises()
    click(wrapper, 'button[value="remove"]')
    await settleUntil(() => wrapper.findAll('.ex-remove').length === 2)

    // The focus never left the window (PRJ-013…018's sentence) and
    // follows the demo's index rule (app.js ~4346): the row that took
    // the removed row's place — the third fixture row, patched in
    // place under its id key.
    const windowEl = windowElement(wrapper)
    expect(windowEl.contains(document.activeElement)).toBe(true)
    expect(document.activeElement).toBe(removeButtonOf(wrapper, 1))
    expect(document.activeElement?.getAttribute('aria-label')).toContain(served[2]!.path)
  })

  it('removing the last row hands focus to Close and shows the empty state', async () => {
    mockState().exclusions = mockState().exclusions.slice(2)
    const served = await servedRows()
    expect(served).toHaveLength(1)
    const { wrapper } = mountWindow()
    await settleUntil(() => wrapper.findAll('.ex-remove').length === 1)

    removeButtonOf(wrapper, 0).focus()
    removeButtonOf(wrapper, 0).click()
    await flushPromises()
    click(wrapper, 'button[value="remove"]')
    await settleUntil(() => wrapper.find('.hist-empty').isVisible())

    const windowEl = windowElement(wrapper)
    expect(windowEl.contains(document.activeElement)).toBe(true)
    expect(document.activeElement).toBe(wrapper.find('button[value="close"]').element)
    // UI-012's toggling: the list hides, the empty paragraph shows.
    expect(wrapper.find('.ar-list').attributes('hidden')).toBeDefined()
    expect(wrapper.find('.hist-empty').text()).toBe('No excluded paths.')
  })

  it('two removals in one window session — the second confirm is a fresh verdict, not the null reset', async () => {
    const served = await servedRows()
    const remove = vi.spyOn(ipc.commands, 'exclusionRemove')
    const { wrapper } = mountWindow()
    await settleUntil(() => wrapper.findAll('.ex-remove').length === 3)

    // Cycle one: remove the first row.
    removeButtonOf(wrapper, 0).focus()
    removeButtonOf(wrapper, 0).click()
    await flushPromises()
    click(wrapper, 'button[value="remove"]')
    await settleUntil(() => wrapper.findAll('.ex-remove').length === 2)
    expect(remove).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenNthCalledWith(1, served[0]!.id)

    // Cycle two, SAME session: the next row's confirm. The D-299
    // round-2 lesson: show() reset the confirm's result to null — a
    // watcher treating that null as a verdict would wipe the freshly
    // captured id and silently no-op this removal.
    removeButtonOf(wrapper, 0).focus()
    removeButtonOf(wrapper, 0).click()
    await flushPromises()
    expect(wrapper.find('button[value="remove"]').exists()).toBe(true)
    click(wrapper, 'button[value="remove"]')
    await settleUntil(() => wrapper.findAll('.ex-remove').length === 1)

    expect(remove).toHaveBeenCalledTimes(2)
    expect(remove).toHaveBeenNthCalledWith(2, served[1]!.id)
    expect(wrapper.find('.scan-row-path').text()).toBe(served[2]!.path)
  })

  it('a stale id is the typed refusal — the row stays and the focus is back on its button', async () => {
    const served = await servedRows()
    const remove = vi.spyOn(ipc.commands, 'exclusionRemove')
    const { wrapper } = mountWindow()
    await settleUntil(() => wrapper.findAll('.ex-remove').length === 3)

    removeButtonOf(wrapper, 0).focus()
    removeButtonOf(wrapper, 0).click()
    await flushPromises()
    // The row left the store while the confirmation sat open (another
    // screen's removal — the stale-screen arm the command refuses):
    // the real mock's `exclusionRemove` will refuse the id.
    mockState().exclusions = mockState().exclusions.filter((row) => row.id !== served[0]!.id)
    click(wrapper, 'button[value="remove"]')
    await flushPromises()
    await flushPromises()

    expect(remove).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledWith(served[0]!.id)
    // The error region renders the envelope (UI-011): the §10 code —
    // and nothing else moved (the last good list stays; no re-read
    // claim replaced it).
    const region = wrapper.find('.app-error')
    expect(region.exists()).toBe(true)
    expect(region.text()).toContain('E_VALIDATION')
    expect(wrapper.findAll('.ex-remove')).toHaveLength(3)
    expect(wrapper.find('.hist-empty').isVisible()).toBe(false)
    // The focus is back on the refused row's own button (the confirm's
    // opener restore) — nothing was lost.
    expect(document.activeElement).toBe(removeButtonOf(wrapper, 0))
  })

  it('marks nothing presentable over a non-envelope removal rejection', async () => {
    vi.spyOn(ipc.commands, 'exclusionRemove').mockRejectedValueOnce(new Error('wiring bug'))
    const { wrapper } = mountWindow()
    await settleUntil(() => wrapper.findAll('.ex-remove').length === 3)

    removeButtonOf(wrapper, 0).focus()
    removeButtonOf(wrapper, 0).click()
    await flushPromises()
    click(wrapper, 'button[value="remove"]')
    await flushPromises()
    await flushPromises()

    // The quiet posture: no alert, the rows untouched, the confirm
    // closed, the focus back on the refused row's button.
    expect(wrapper.find('.app-error').exists()).toBe(false)
    expect(wrapper.findAll('.ex-remove')).toHaveLength(3)
    expect(wrapper.find('button[value="remove"]').exists()).toBe(false)
    expect(wrapper.find('.hist-empty').isVisible()).toBe(false)
    expect(document.activeElement).toBe(removeButtonOf(wrapper, 0))
  })

  it('a stale re-read answer cannot bury a fresher one (the overlapping second removal)', async () => {
    // The round-1 P2-1 interleaving, as a regression pin: the removal
    // flow's confirm closes while its re-read is still in flight, so a
    // SECOND removal can start before the first re-read settles. The
    // first re-read stalls behind a gate holding the list as it stood
    // BEFORE any removal — a genuinely stale answer — and the second
    // removal runs a real re-read to completion first. The token guard
    // must skip the stale landing; without it the released answer
    // resurrects both removed rows.
    const remove = vi.spyOn(ipc.commands, 'exclusionRemove')
    // The stale answer: the wire's own rows, captured before any
    // removal moved the store — and captured BEFORE the call-counting
    // spy exists, so the count below is the window's own calls only.
    const staleAnswer = await ipc.commands.exclusionsList()
    expect(staleAnswer).toHaveLength(3)
    const list = vi.spyOn(ipc.commands, 'exclusionsList')
    const { wrapper } = mountWindow()
    await settleUntil(() => wrapper.findAll('.ex-remove').length === 3)

    let releaseStale: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      releaseStale = resolve
    })
    list.mockImplementationOnce(() => gate.then(() => Promise.resolve(staleAnswer)))

    // Removal A: the confirm closes with its re-read still gated.
    removeButtonOf(wrapper, 0).focus()
    removeButtonOf(wrapper, 0).click()
    await flushPromises()
    click(wrapper, 'button[value="remove"]')
    await settleUntil(() => remove.mock.calls.length === 1)
    // The last good list stays while the re-read hangs.
    expect(wrapper.findAll('.ex-remove')).toHaveLength(3)

    // Removal B — the second intent on the not-yet-updated list —
    // runs its re-read to completion through the REAL mock.
    removeButtonOf(wrapper, 1).focus()
    removeButtonOf(wrapper, 1).click()
    await flushPromises()
    click(wrapper, 'button[value="remove"]')
    await settleUntil(() => wrapper.findAll('.ex-remove').length === 1)
    expect(remove).toHaveBeenCalledTimes(2)

    // The stale answer lands: the token skips it — the window keeps
    // showing the SERVED truth, not the pre-removal world.
    releaseStale?.()
    await flushPromises()
    await flushPromises()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(wrapper.findAll('.scan-row-path').map((node) => node.text())).toEqual([
      '/home/dev/src/excluded/legacy-mono-2',
    ])
    expect(list.mock.calls.length).toBe(3)
  })

  it('a stale re-read FAILURE cannot overwrite a fresh success', async () => {
    // The token's catch arm (the round-1 P2-1 fix): the gated re-read
    // resolves a REFUSAL after the second removal's fresh success has
    // already landed — a stale failure must not paint the envelope
    // over a good list.
    const list = vi.spyOn(ipc.commands, 'exclusionsList')
    const { wrapper } = mountWindow()
    await settleUntil(() => wrapper.findAll('.ex-remove').length === 3)
    const remove = vi.spyOn(ipc.commands, 'exclusionRemove')

    let releaseStale: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      releaseStale = resolve
    })
    list.mockImplementationOnce(() =>
      gate.then(() => Promise.reject(mockAppError('E_SYNC_RUNNING', 'errors.sync_running', {}))),
    )

    // Removal A: its re-read hangs on the failing gate.
    removeButtonOf(wrapper, 0).focus()
    removeButtonOf(wrapper, 0).click()
    await flushPromises()
    click(wrapper, 'button[value="remove"]')
    await settleUntil(() => remove.mock.calls.length === 1)

    // Removal B: a real re-read to completion — the fresh truth.
    removeButtonOf(wrapper, 1).focus()
    removeButtonOf(wrapper, 1).click()
    await flushPromises()
    click(wrapper, 'button[value="remove"]')
    await settleUntil(() => wrapper.findAll('.ex-remove').length === 1)
    expect(wrapper.find('.app-error').exists()).toBe(false)

    // The stale refusal lands: skipped — no phantom envelope over the
    // good list.
    releaseStale?.()
    await flushPromises()
    await flushPromises()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(wrapper.find('.app-error').exists()).toBe(false)
    expect(wrapper.findAll('.scan-row-path').map((node) => node.text())).toEqual([
      '/home/dev/src/excluded/legacy-mono-2',
    ])
  })

  it('a failed re-read after a successful removal renders the envelope and keeps the last good list', async () => {
    const served = await servedRows()
    const { wrapper } = mountWindow()
    await settleUntil(() => wrapper.findAll('.ex-remove').length === 3)

    // The removal succeeds (the real mock moves), its confirmation
    // re-read refuses.
    vi.spyOn(ipc.commands, 'exclusionsList').mockRejectedValueOnce(
      mockAppError('E_SYNC_RUNNING', 'errors.sync_running', {}),
    )
    removeButtonOf(wrapper, 0).focus()
    removeButtonOf(wrapper, 0).click()
    await flushPromises()
    click(wrapper, 'button[value="remove"]')
    await settleUntil(() => wrapper.find('.app-error').exists())

    // The envelope in the window's region; the last good list stays —
    // the honest stale screen (the removed row still rendered) until a
    // read succeeds; the focus rule still landed inside the window.
    expect(wrapper.find('.app-error').text()).toContain('E_SYNC_RUNNING')
    expect(wrapper.findAll('.ex-remove')).toHaveLength(3)
    expect(windowElement(wrapper).contains(document.activeElement)).toBe(true)
    expect(document.activeElement).toBe(removeButtonOf(wrapper, 0))
    // The store moved — the truth the next successful read serves
    // (this test removes only the first row).
    expect((await servedRows()).map((row) => row.id)).toEqual([served[1]!.id, served[2]!.id])
  })
})

describe('ExcludedPathsDialog close contract (the T-149 result union)', () => {
  it("the window's Close closes the window with the canonical 'close'", async () => {
    const { wrapper, dialog } = mountWindow()
    await settleUntil(() => wrapper.findAll('.ex-remove').length === 3)
    click(wrapper, 'button[value="close"]')
    await flushPromises()
    expect(dialog.open).toBe(false)
    expect(dialog.result).toBe('close')
  })

  it("opening focuses the Close action — the demo's own recorded fact", async () => {
    // The frozen demo focuses the Close button on open (app.js ~4323,
    // `exCloseBtn.focus()`); this window's BaseModal opening contract
    // lands on the same control structurally — the list is the
    // window's own mount fetch, so at showModal() time the not-yet-
    // loaded dialog's first focusable IS the Close action. The demo's
    // literal and the framework's contract agree; the deviation from
    // the archived window's first-row reading (D-282) is the fetch
    // posture — that window receives its rows through the payload
    // before the opening.
    const { wrapper } = mountWindow()
    await settleUntil(() => wrapper.findAll('.ex-remove').length === 3)
    expect(document.activeElement).toBe(wrapper.find('button[value="close"]').element)
  })
})
