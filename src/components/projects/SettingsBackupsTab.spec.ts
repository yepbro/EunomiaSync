// The settings Backups tab's component pins (T-164, BKP-004, D-308;
// the save action live since T-354, BKP-012, D-313) — the card's
// acceptance: a component test of the table on the mocks. The
// oracles are the spec literals, the REAL mock backend world (the
// tab drives the real paged `backupsList` and the real `backupSave`;
// a spy records the call without replacing it) and the mock fixture's
// own builder facts (the per-project history: statuses
// discarded/missing/pruned/ok oldest to newest, sizes 64·(n+1)
// bytes, the oldest row's run swept to null) — not the component's
// internals. Vitest runs against the mock IPC backend
// (vite.config.ts's env).
//
// The zone pin (the Activity window's idiom, D-302 round-2 P3-F2):
// the when/tooltip cells render in the SYSTEM zone, so the tests pin
// TZ through the runtime env and restore the host's value — Node
// re-reads process.env.TZ per Date operation on POSIX.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import SettingsBackupsTab from './SettingsBackupsTab.vue'
import { i18n } from '../../i18n'
import { ipc } from '../../ipc'
import { mockState, resetMockState, type MockProjectRow } from '../../ipc/mock/state'
import { BASE_TS_MS, type FixtureProfile } from '../../ipc/fixtures/generator'
import { isoUtc } from '../../ipc/fixtures/rng'

/** A small pinned world: 3 active projects, 1 archived (no adds). */
const PROFILE: FixtureProfile = {
  seed: 11,
  projects: 3,
  instructions: 1,
  headings: 0,
  assignments: 0,
  archivedProjects: 1,
  variantsPerInstruction: 1,
  exclusions: 0,
}

/** The mock's first active row, in `sort_order`. */
function firstActiveRow(): MockProjectRow {
  const row = mockState()
    .projects.filter((candidate) => candidate.state === 'active')
    .sort((a, b) => a.sortOrder - b.sortOrder)[0]
  if (row === undefined) throw new Error('fixture drift: no active project')
  return row
}

const mounted: VueWrapper[] = []

const mountTab = (projectId: string): VueWrapper => {
  const wrapper = mount(SettingsBackupsTab, {
    props: { projectId },
    global: { plugins: [i18n] },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return wrapper
}

/** Drains the macrotask queue until the predicate holds (the house
 * settle idiom): a settled answer IS the fetch's install. */
async function settleUntil(predicate: () => boolean): Promise<void> {
  for (let round = 0; round < 100; round += 1) {
    await flushPromises()
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error('the tab did not settle within the drain bound')
}

const bodyCells = (wrapper: VueWrapper): string[][] =>
  wrapper.findAll('tbody tr').map((tr) => tr.findAll('td').map((td) => td.text()))

// The host's zone, captured before the file's pin overwrites it (the
// restore must give back what the host had). The app's tsconfig
// carries no Node types, so the runtime object is reached the way the
// test honestly means it: through globalThis (Vitest runs on Node).
const runtimeEnv: Record<string, string | undefined> | undefined = (
  globalThis as { process?: { env: Record<string, string | undefined> } }
).process?.env
let hostTz: string | undefined

beforeEach(() => {
  hostTz = runtimeEnv?.TZ
  if (runtimeEnv !== undefined) runtimeEnv.TZ = 'America/Los_Angeles'
  resetMockState(PROFILE)
})

afterEach(() => {
  vi.restoreAllMocks()
  if (runtimeEnv !== undefined) {
    if (hostTz === undefined) delete runtimeEnv.TZ
    else runtimeEnv.TZ = hostTz
  }
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

describe('SettingsBackupsTab — the BKP-004 table over the mock page', () => {
  it('renders the five columns and the fixture history newest-first', async () => {
    const project = firstActiveRow()
    const { backupRecords } = mockState()
    const history = backupRecords.filter((row) => row.projectId === project.id)
    // The fixture's own builder facts: four rows, statuses oldest to
    // newest discarded/missing/pruned/ok — the served page reverses
    // them (the wire's newest-first order).
    expect(history).toHaveLength(4)

    const wrapper = mountTab(project.id)
    await settleUntil(() => wrapper.findAll('tbody tr').length === 4)

    // The header: the four BKP-004 columns + the visually-hidden save
    // action label.
    const headers = wrapper.findAll('thead th').map((th) => th.text())
    expect(headers).toEqual([
      'Date and time',
      'File',
      'Size',
      'Sync run',
      'Save backup to a file', // the visually-hidden action header (BKP-012)
    ])
    expect(wrapper.find('caption').text()).toBe('Backup copies')

    const rows = bodyCells(wrapper)
    // Newest first: ok (256 B), pruned (192 B), missing (128 B),
    // discarded (64 B); the run ids ride the fixture's own naming and
    // the oldest run is the swept null — the em-dash honest cell.
    expect(rows[0]).toEqual([
      expect.stringMatching(/\d/),
      history[3]!.source_path,
      '256 B',
      `${project.id}-run-3`,
      '', // the save button's cell (svg only)
    ])
    expect(rows[1]![2]).toBe('192 B')
    expect(rows[1]![3]).toBe(`${project.id}-run-2`)
    expect(rows[2]![2]).toBe('128 B')
    expect(rows[2]![3]).toBe(`${project.id}-run-1`)
    expect(rows[3]![2]).toBe('64 B')
    expect(rows[3]![3]).toBe('—')
    // The date cell always renders with the zone (UI-020), whatever
    // the host locale makes of the rest of the stamp.
    expect(rows[0]![0]).toMatch(/GMT|UTC|[+-]\d{2}:?\d{2}/)
  })

  it('sends the at-rest query exactly as the scope — no page fields', async () => {
    const project = firstActiveRow()
    const listSpy = vi.spyOn(ipc.commands, 'backupsList')
    const wrapper = mountTab(project.id)
    await settleUntil(() => wrapper.findAll('tbody tr').length === 4)

    expect(listSpy).toHaveBeenCalledTimes(1)
    const query = listSpy.mock.calls[0]?.[0]
    // D-308 reading 2: the wire's default page IS the tab's window —
    // no limit/offset leaves the tab, so the wire owns its default.
    expect(Object.keys(query ?? {})).toEqual(['project_id'])
    expect(query?.project_id).toBe(project.id)
  })

  it('shows the loading claim first and claims nothing else until settled', async () => {
    const project = firstActiveRow()
    // The mount fetch stalls behind a gate, then falls through to the
    // REAL mock (the Activity window's gated-fetch idiom) — the
    // settled answer is the genuine page, not a test-built twin.
    const originalList = ipc.commands.backupsList
    let releaseFetch: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      releaseFetch = resolve
    })
    vi.spyOn(ipc.commands, 'backupsList').mockImplementationOnce((query) =>
      gate.then(() => originalList(query)),
    )

    const wrapper = mountTab(project.id)
    // The mount's first render: the fetch has not settled, the tab
    // claims nothing yet — the loading hint shows, the empty sentence
    // is hidden, no rows.
    expect(wrapper.find('.ps-backups-loading').isVisible()).toBe(true)
    expect(wrapper.find('.ps-backups-empty').isVisible()).toBe(false)
    expect(wrapper.findAll('tbody tr')).toHaveLength(0)
    releaseFetch?.()
    await settleUntil(() => wrapper.find('.ps-backups-loading').isVisible() === false)
    expect(wrapper.findAll('tbody tr')).toHaveLength(4)
    expect(wrapper.find('.ps-backups-empty').isVisible()).toBe(false)
  })

  it('shows the honest empty sentence over a settled, successful zero page', async () => {
    const project = firstActiveRow()
    const state = mockState()
    state.backupRecords = state.backupRecords.filter((row) => row.projectId !== project.id)

    const wrapper = mountTab(project.id)
    await settleUntil(() => wrapper.find('.ps-backups-empty').isVisible())
    expect(wrapper.find('.ps-backups-loading').isVisible()).toBe(false)
    expect(wrapper.findAll('tbody tr')).toHaveLength(0)
    expect(wrapper.find('.ps-backups-empty').text()).toBe(
      'No backup copies yet — they appear here after syncs.',
    )
  })

  it('renders the §7.10 refusal in the panel and keeps the empty claim hidden', async () => {
    // An unknown project id is the typed E_VALIDATION refusal (the
    // revisions_list twin: a caller bug, never silently "no backups").
    const wrapper = mountTab('no-such-project-id')
    await settleUntil(() => wrapper.find('.app-error').exists())
    expect(wrapper.find('.app-error').text()).toContain('E_VALIDATION')
    // The failed read never claims the history is empty (the
    // loadFailed split — the FACT gates the claim).
    expect(wrapper.find('.ps-backups-empty').isVisible()).toBe(false)
    expect(wrapper.find('.ps-backups-loading').isVisible()).toBe(false)
    expect(wrapper.findAll('tbody tr')).toHaveLength(0)
  })

  it('marks nothing presentable over a non-envelope rejection', async () => {
    const project = firstActiveRow()
    vi.spyOn(ipc.commands, 'backupsList').mockRejectedValueOnce(new Error('wiring bug'))
    const wrapper = mountTab(project.id)
    await settleUntil(() => wrapper.find('.ps-backups-loading').isVisible() === false)
    // The quiet posture: no alert, no empty claim, no rows.
    expect(wrapper.find('.app-error').exists()).toBe(false)
    expect(wrapper.find('.ps-backups-empty').isVisible()).toBe(false)
    expect(wrapper.findAll('tbody tr')).toHaveLength(0)
  })

  it('consumes A PAGE: 51 rows answer 50 rendered plus the honest notice', async () => {
    const project = firstActiveRow()
    const state = mockState()
    // 47 rows newer than the fixture era join the seeded four: the
    // default page serves exactly 50 of the 51, the NEWEST fifty —
    // the served page rides the wire's sort, not the array order.
    for (let i = 0; i < 47; i += 1) {
      state.backupRecords.push({
        id: `${project.id}-bak-new-${i}`,
        sync_run_id: `${project.id}-run-new-${i}`,
        source_path: `${project.path}/NEW.md`,
        backup_path: `backups/${project.id}__/NEW.md.${`${i}`.padStart(8, '0')}.bak`,
        size_bytes: 700 + i,
        status: 'ok',
        created_at: isoUtc(BASE_TS_MS + (1000 + i) * 1000),
        projectId: project.id,
      })
    }

    const wrapper = mountTab(project.id)
    await settleUntil(() => wrapper.findAll('tbody tr').length === 50)
    expect(wrapper.findAll('tbody tr')).toHaveLength(50)
    expect(wrapper.find('.ps-backups-empty').isVisible()).toBe(false)

    const notice = wrapper.find('.ps-backups-truncated')
    expect(notice.isVisible()).toBe(true)
    expect(notice.text()).toBe('Showing the newest 50 of 51 copies.')
    // The page's top is the newest pushed row — the newest window.
    expect(bodyCells(wrapper)[0]![1]).toBe(`${project.path}/NEW.md`)
  })

  it('keeps the P1 boundary: the interactive surface is exactly the save buttons', async () => {
    const project = firstActiveRow()
    // The richest page the contract serves: all four §6.2 statuses on
    // one screen (the fixture's own history).
    const wrapper = mountTab(project.id)
    await settleUntil(() => wrapper.findAll('tbody tr').length === 4)

    // The affordance scan is the INTERACTIVE set — anchors and
    // role=button elements included, not a raw text scan (a text scan
    // misses non-button affordances and cannot match the hint's own
    // "restoring" word, which is copy, not a control). Exactly the
    // four save icon buttons are interactive, and no control's
    // accessible name carries the restore family.
    const interactive = wrapper.findAll('a, button, [role="button"], input, select, textarea')
    expect(interactive).toHaveLength(4)
    for (const element of interactive) {
      expect(element.classes()).toContain('cell-icon--save')
      const named = `${element.attributes('aria-label') ?? ''} ${element.attributes('title') ?? ''} ${element.text()}`
      expect(named).toMatch(/^Save backup to a file — /)
      expect(named).not.toMatch(/restor|diff|rollback|revert/i)
    }
    // The standing hint NAMES restore as a later stage — the mock-up's
    // own copy, deliberately not an affordance (D-308 reading 7). The
    // copy exemption is surgical: that one node is removed from a
    // clone of the rendered tab and the REMAINDER must carry no member
    // of the restore family — a non-semantic clickable element (no
    // role, no button tag) would slip the interactive scan, so the
    // text itself is the last gate (the round-2 hardening).
    const hints = wrapper.findAll('.ps-hint')
    expect(hints[hints.length - 1]!.text()).toMatch(/restoring/i)
    const clone = wrapper.element.cloneNode(true) as HTMLElement
    const hintNodes = clone.querySelectorAll('.ps-hint')
    hintNodes[hintNodes.length - 1]?.remove()
    expect(/restor|diff|rollback|revert/i.test(clone.textContent ?? '')).toBe(false)
  })

  it('carries a save button in every row, named with that row’s file and date', async () => {
    const project = firstActiveRow()
    const wrapper = mountTab(project.id)
    await settleUntil(() => wrapper.findAll('tbody tr').length === 4)

    const history = mockState().backupRecords.filter((row) => row.projectId === project.id)
    const tableRows = wrapper.findAll('tbody tr')
    // The AC's label half (T-354): EVERY row carries its save button,
    // and the button's accessible name names THAT row's file plus a
    // date (BKP-012's tooltip fact; the date half's exact rendering is
    // the host locale's — the unit spec pins it under an explicit
    // locale). The title mirrors the aria-label.
    expect(tableRows).toHaveLength(history.length)
    for (let n = 0; n < tableRows.length; n += 1) {
      const button = tableRows[n]!.find('button')
      expect(button.exists()).toBe(true)
      const label = button.attributes('aria-label') ?? ''
      // The served page is newest-first; fixture history is oldest
      // first — row n is history's (length − 1 − n)-th record.
      expect(label).toContain(history[history.length - 1 - n]!.source_path)
      expect(label).toMatch(/\d/)
      expect(button.attributes('title')).toBe(label)
    }
  })

  it('the save click calls backupSave with exactly the clicked row’s id', async () => {
    const project = firstActiveRow()
    const saveSpy = vi.spyOn(ipc.commands, 'backupSave')
    const wrapper = mountTab(project.id)
    await settleUntil(() => wrapper.findAll('tbody tr').length === 4)

    // The served page's top row is the live `ok` copy — its export
    // passes the command's own status gate. The click sends exactly
    // the row's id (BKP-012's AC; the former T-164 inertness pin,
    // deliberately re-trued by this card — D-313).
    const history = mockState().backupRecords.filter((row) => row.projectId === project.id)
    await wrapper.find('tbody button').trigger('click')
    await settleUntil(() => wrapper.find('.ps-backups-saved').text() !== '')

    expect(saveSpy).toHaveBeenCalledTimes(1)
    expect(saveSpy.mock.calls[0]).toEqual([history[3]!.id])
    expect(wrapper.findAll('tbody tr')).toHaveLength(4)
  })

  it('a successful save announces the written path and renders no refusal', async () => {
    const project = firstActiveRow()
    const wrapper = mountTab(project.id)
    await settleUntil(() => wrapper.findAll('tbody tr').length === 4)

    // The oracle is the command's own answer (read-only on the mock):
    // the line must render THE ANSWER, not a re-derived name.
    const expected = await ipc.commands.backupSave(`${project.id}-bak-3`)
    expect(typeof expected).toBe('string')

    await wrapper.find('tbody button').trigger('click')
    await settleUntil(() => wrapper.find('.ps-backups-saved').text() !== '')
    expect(wrapper.find('.ps-backups-saved').text()).toBe(`Backup saved to ${expected}`)
    expect(wrapper.find('.app-error').exists()).toBe(false)
  })

  it('a fresh intent clears the prior confirmation — both halves of reading 2', async () => {
    const project = firstActiveRow()
    const wrapper = mountTab(project.id)
    await settleUntil(() => wrapper.findAll('tbody tr').length === 4)

    // Row 0 exports through: the confirmation names its path.
    await wrapper.find('tbody button').trigger('click')
    await settleUntil(() => wrapper.find('.ps-backups-saved').text() !== '')

    // The next intent is the `pruned` row: the stale path line is
    // gone the moment the refusal lands (reading 2: a stale
    // "saved to X" above a new outcome invites misreading which
    // export it names). Without the intent-time clear this stays
    // non-empty — the pin reddens exactly there (M10).
    await wrapper.findAll('tbody button')[1]!.trigger('click')
    await settleUntil(() => wrapper.find('.app-error').exists())
    expect(wrapper.find('.app-error').text()).toContain('E_RESTORE_SOURCE_MISSING')
    expect(wrapper.find('.ps-backups-saved').text()).toBe('')
  })

  it('a pruned row refuses with E_RESTORE_SOURCE_MISSING; a fresh intent clears it', async () => {
    const project = firstActiveRow()
    const wrapper = mountTab(project.id)
    await settleUntil(() => wrapper.findAll('tbody tr').length === 4)

    // Served newest-first: the second row is the `pruned` copy. The
    // refusal is the command's own vocabulary (BKP-012, D-233), the
    // panel is the tab's own envelope region (D-308's posture).
    await wrapper.findAll('tbody button')[1]!.trigger('click')
    await settleUntil(() => wrapper.find('.app-error').exists())
    expect(wrapper.find('.app-error').text()).toContain('E_RESTORE_SOURCE_MISSING')
    // No confirmation over a refusal: nothing was written.
    expect(wrapper.find('.ps-backups-saved').text()).toBe('')

    // A fresh intent clears the refusal (D-313 reading 3): the live
    // `ok` row exports through and the outcome is the confirmation.
    await wrapper.find('tbody button').trigger('click')
    await settleUntil(() => wrapper.find('.ps-backups-saved').text() !== '')
    expect(wrapper.find('.app-error').exists()).toBe(false)
  })

  it('a cancelled dialog answers nothing: no confirmation, no refusal', async () => {
    const project = firstActiveRow()
    // The mock's one-shot latch IS the dialog's "cancel" answer
    // (T-394's stand-in; the real command answers `None`).
    mockState().backupExportCancelled = true
    const wrapper = mountTab(project.id)
    await settleUntil(() => wrapper.findAll('tbody tr').length === 4)

    await wrapper.find('tbody button').trigger('click')
    await settleUntil(
      () => wrapper.findAll('tbody button')[0]!.attributes('disabled') === undefined,
    )
    // The quiet posture (D-313 reading 4): neither a success claim
    // nor a refusal — the user answered the OS dialog themselves.
    expect(wrapper.find('.ps-backups-saved').text()).toBe('')
    expect(wrapper.find('.app-error').exists()).toBe(false)
  })

  it('an in-flight save rests the whole column: no second send until it settles', async () => {
    const project = firstActiveRow()

    // Layer 1, the double-click race probe (rule 7's synchronous
    // window): two clicks in ONE JS turn — the DOM cannot have
    // patched `disabled` between them (Vue batches), so the HANDLER's
    // own guard must bail the second send. Raw dispatchEvent, not
    // trigger(): the button is enabled, the race is real.
    const raceSpy = vi.spyOn(ipc.commands, 'backupSave')
    const raceWrapper = mountTab(project.id)
    await settleUntil(() => raceWrapper.findAll('tbody tr').length === 4)
    const raceButton = raceWrapper.find('tbody button')
    raceButton.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    raceButton.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flushPromises()
    expect(raceSpy).toHaveBeenCalledTimes(1)
    raceSpy.mockRestore()

    // Layer 2, the resting attribute over a genuine gated flight: the
    // export stalls behind a gate, then falls through to the REAL
    // mock (the gated-fetch idiom).
    const originalSave = ipc.commands.backupSave
    let releaseSave: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      releaseSave = resolve
    })
    const saveSpy = vi
      .spyOn(ipc.commands, 'backupSave')
      .mockImplementationOnce((id) => gate.then(() => originalSave(id)))

    const wrapper = mountTab(project.id)
    await settleUntil(() => wrapper.findAll('tbody tr').length === 4)

    await wrapper.find('tbody button').trigger('click')
    // In flight: EVERY save button rests (D-313 reading 1 — one
    // guarded region; the real command opens a blocking OS dialog
    // per call, two concurrent exports would stack two dialogs).
    expect(saveSpy).toHaveBeenCalledTimes(1)
    for (const button of wrapper.findAll('tbody button')) {
      expect(button.attributes('disabled')).toBeDefined()
    }

    releaseSave?.()
    await settleUntil(
      () => wrapper.findAll('tbody button')[0]!.attributes('disabled') === undefined,
    )
    // Settled: the column re-arms and the answer is the confirmation.
    expect(wrapper.find('.ps-backups-saved').text() !== '').toBe(true)
  })

  it('marks nothing over a non-envelope save rejection (the quiet posture)', async () => {
    const project = firstActiveRow()
    vi.spyOn(ipc.commands, 'backupSave').mockRejectedValueOnce(new Error('wiring bug'))
    const wrapper = mountTab(project.id)
    await settleUntil(() => wrapper.findAll('tbody tr').length === 4)

    await wrapper.find('tbody button').trigger('click')
    await settleUntil(
      () => wrapper.findAll('tbody button')[0]!.attributes('disabled') === undefined,
    )
    expect(wrapper.find('.app-error').exists()).toBe(false)
    expect(wrapper.find('.ps-backups-saved').text()).toBe('')
  })
})
