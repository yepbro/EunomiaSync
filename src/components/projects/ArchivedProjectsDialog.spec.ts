// The archived-projects window's pins (T-166/T-439, D-10, PRJ-013…018,
// UI-010): the rows are the projects store's include_archived read
// (D-396 readings 1/3 — the void payload, the D-310 posture), the
// per-row display facts (path, origin, the archive stamp's date)
// arrive through the window's own `project_get` fan-out (D-396
// reading 4; the stamp's date rides the same answer since T-481,
// D-446 reading 1), the stamp renders the dated wording once the
// facts settle and the date-less one over absent or null answers
// (D-446 reading 3), Restore confirms
// BEFORE any command leaves (UI-010), a confirmed restore goes through
// the store's `restoreProject` and removes exactly that row, and after
// the removal the focus stays inside the window.
//
// The oracles are the spec's literals, the useDialog state, the store's
// own lists, and the REAL mock backend world (a confirmed restore flips
// the fixture row to `active`; the window's active-columns reload is
// read off the same store the window uses). Vitest runs against the
// mock IPC backend (vite.config.ts's env), so `ipc.commands` IS the
// mock here; the refusal arms spy one rejection over the facade seam,
// and the happy-path pins drive the REAL mock commands — a spy only
// records the call or defers the answer, no mock implementation
// replaces the world.
//
// The seed-era unknown-id refusal pin is gone with the payload rows:
// the store's list is the backend's own answer, so every id the window
// holds is a row the backend knows — the unknown-id arm is no longer
// reachable from this UI (the refusal surface is pinned through the
// spied E_SYNC_RUNNING arm and the non-envelope quiet posture instead).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount, type DOMWrapper } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import ArchivedProjectsDialog from './ArchivedProjectsDialog.vue'
import type { AppDialogs } from '../ui/app-dialogs'
import { useDialog, type Dialog } from '../ui/useDialog'
import { i18n } from '../../i18n'
import { ipc } from '../../ipc'
import { formatDate } from '../../date'
import { mockAppError } from '../../ipc/mock/errors'
import { mockState, resetMockState, type MockProjectRow } from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'
import { useProjectsStore } from '../../stores/projects/store'

/** A small pinned world: 4 projects, the last 2 archived. */
const PROFILE: FixtureProfile = {
  seed: 9,
  projects: 4,
  instructions: 1,
  headings: 0,
  assignments: 0,
  archivedProjects: 2,
  variantsPerInstruction: 1,
  exclusions: 0,
}

/** An empty archived half: the empty-state world. */
const ZERO_PROFILE: FixtureProfile = { ...PROFILE, projects: 2, archivedProjects: 0 }

/** A single archived row: the one-row behavioral world (the confirm
 * gate's Esc/cancel arms, the refusal arms, the last-row focus). */
const SOLO_PROFILE: FixtureProfile = { ...PROFILE, projects: 3, archivedProjects: 1 }

/** The mock's archived rows, in `sort_order` (§6.4 keeps their place).
 * The REAL row references — the tests stage facts on them directly
 * (the §5.7-marking posture: the row state is the test's to own). */
function archivedMocks(): MockProjectRow[] {
  return mockState()
    .projects.filter((row) => row.state === 'archived')
    .sort((a, b) => a.sortOrder - b.sortOrder)
}

const mounted: VueWrapper[] = []

type ArchivedDialog = Dialog<
  AppDialogs['projects.archived']['payload'],
  AppDialogs['projects.archived']['result']
>

/**
 * Mounts the window over the world's store (the same Pinia instance the
 * test reads) and lets the mount read and the facts fan-out settle.
 * The world is staged BEFORE this call (resetMockState in beforeEach,
 * then any row mutations).
 */
const mountWindow = async (): Promise<{ wrapper: VueWrapper; dialog: ArchivedDialog }> => {
  const dialog = useDialog<ArchivedDialog['payload'], ArchivedDialog['result']>()
  dialog.show(undefined)
  const wrapper = mount(ArchivedProjectsDialog, {
    props: { dialog },
    global: { plugins: [i18n, pinia] },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  await flushPromises()
  return { wrapper, dialog }
}

let pinia: ReturnType<typeof createPinia>

beforeEach(() => {
  pinia = createPinia()
  setActivePinia(pinia)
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

const restoreButtonOf = (wrapper: VueWrapper, index: number): HTMLButtonElement =>
  wrapper.findAll('.ar-restore')[index]?.element as HTMLButtonElement

const windowElement = (wrapper: VueWrapper): Element => wrapper.find('.archived-dialog').element

/** The open confirmation dialog (the window's h2 reads "Archived
 * projects", the confirm's "Restore project"). */
const confirmOf = (wrapper: VueWrapper): DOMWrapper<HTMLDialogElement> => {
  const confirm = wrapper
    .findAll('dialog')
    .find((node) => node.find('h2').text() === 'Restore project')
  if (confirm === undefined) throw new Error('the confirmation dialog is not open')
  return confirm
}

describe('ArchivedProjectsDialog row facts (PRJ-013…018: dot, name, path, stamp, origin)', () => {
  it('a row renders the palette-token color dot, the name and the fetched path', async () => {
    const mock = archivedMocks()[0]
    if (mock === undefined) throw new Error('fixture drift: no archived row')
    const { wrapper } = await mountWindow()

    // The dot goes through the isProjectColor boundary into the
    // member's palette token (the ProjectColumnHeader posture) —
    // theme-aware, no raw hex.
    expect(wrapper.find('.proj-color').attributes('style')).toContain(`var(--proj-${mock.color})`)
    expect(wrapper.find('.scan-row-name').text()).toBe(mock.name)
    // The path is the per-row project_get answer (D-396 reading 4) —
    // the real mock command served the fixture row's path.
    expect(wrapper.find('.scan-row-path').text()).toBe(mock.path)
  })

  it('the row carries the dated Archived stamp and the origin wording', async () => {
    const mock = archivedMocks()[0]
    if (mock === undefined) throw new Error('fixture drift: no archived row')
    mock.addedVia = 'manual'
    const { wrapper } = await mountWindow()

    // The FIRST row's meta pair (the world holds two archived rows).
    const row = wrapper.findAll('.scan-row')[0]
    if (row === undefined) throw new Error('no row rendered')
    const meta = row.findAll('.ar-meta').map((node) => node.text())
    // The stamp is the D-10 screens' dated form: "Archived <date>"
    // over the row's `archived_at`. The expected day is computed by
    // the SAME formatter and default options the mapper used — the
    // composition is the pin here (the wrap plus the formatter's own
    // answer, locale-independent by construction), while the exact
    // calendar-day literals live in the mapper's suite under pinned
    // locale+zone (archived-views.spec).
    expect(meta).toHaveLength(2)
    expect(meta[0]).toBe(`Archived ${formatDate(mock.archivedAt ?? '')}`)
    expect(meta[0]).not.toBe('Archived')
    expect(meta[1]).toBe('Manual')
  })

  it('a row whose answer served no stamp renders the date-less wording — never a fabricated day', async () => {
    const mock = archivedMocks()[0]
    if (mock === undefined) throw new Error('fixture drift: no archived row')
    // The §5.7-marking posture: stage the wire lie directly — an
    // archived row the read answers with `null` (the invariant's
    // active half) — and the stamp degrades to the date-less arm
    // (D-446 reading 3, the D-310 reading-4 degrade posture).
    mock.archivedAt = null
    const { wrapper } = await mountWindow()

    const row = wrapper.findAll('.scan-row')[0]
    if (row === undefined) throw new Error('no row rendered')
    const meta = row.findAll('.ar-meta').map((node) => node.text())
    expect(meta[0]).toBe('Archived')
    // The rest of the row is unaffected: the facts still arrive.
    expect(row.find('.scan-row-path').text()).toBe(mock.path)
  })

  it('a malformed stored stamp degrades like a null one — the row keeps its facts, the fan-out continues (the round-1 P2-2)', async () => {
    const mocks = archivedMocks()
    if (mocks.length < 2) throw new Error('fixture drift: two archived rows needed')
    // The §5.7-marking posture: the FIRST row's stamp is a malformed
    // TEXT value (the column is plain text; the DB-014 verifier
    // checks coherence, not the format). The mapper degrades it to
    // the date-less arm the T-463 drifted-literal way — the row
    // keeps its path and origin, and the SECOND row's fetch is not
    // aborted by the first row's bad value.
    ;(mocks[0] as { archivedAt: string | null }).archivedAt = 'not-a-timestamp'
    const { wrapper } = await mountWindow()

    const rows = wrapper.findAll('.scan-row')
    expect(rows[0].findAll('.ar-meta')[0]?.text()).toBe('Archived')
    expect(rows[0].find('.scan-row-path').text()).toBe(mocks[0].path)
    // The later row still fetched: its dated stamp and facts landed.
    expect(rows[1].findAll('.ar-meta')[0]?.text()).toBe(
      `Archived ${formatDate(mocks[1].archivedAt ?? '')}`,
    )
    expect(rows[1].find('.scan-row-path').text()).toBe(mocks[1].path)
    // The quiet posture: a degraded stamp is not a §7.10 envelope.
    expect(wrapper.find('.app-error').exists()).toBe(false)
  })

  it('a scan-found row reads "Found by scan"', async () => {
    const mock = archivedMocks()[0]
    if (mock === undefined) throw new Error('fixture drift: no archived row')
    // The fixture rows are scan-found by default; the pin owns the
    // fact anyway (the staging is the test's, not a hidden baseline).
    mock.addedVia = 'scan'
    const { wrapper } = await mountWindow()

    const row = wrapper.findAll('.scan-row')[0]
    if (row === undefined) throw new Error('no row rendered')
    expect(row.findAll('.ar-meta')[1]?.text()).toBe('Found by scan')
  })

  it('a foreign origin literal renders verbatim (the D-310 reading 4 degrade)', async () => {
    const mock = archivedMocks()[0]
    if (mock === undefined) throw new Error('fixture drift: no archived row')
    // The wire's added_via is a closed vocabulary, but the mock row's
    // narrow type is not the wire's guarantee — stage the literal the
    // stored spelling could degrade to.
    ;(mock as { addedVia: string }).addedVia = 'imported'
    const { wrapper } = await mountWindow()

    const row = wrapper.findAll('.scan-row')[0]
    if (row === undefined) throw new Error('no row rendered')
    expect(row.findAll('.ar-meta')[1]?.text()).toBe('imported')
  })

  it('the Restore button repeats the project name for screen readers', async () => {
    const mock = archivedMocks()[0]
    if (mock === undefined) throw new Error('fixture drift: no archived row')
    const { wrapper } = await mountWindow()

    expect(restoreButtonOf(wrapper, 0).getAttribute('aria-label')).toBe(`Restore ${mock.name}`)
  })

  it('before the facts settle the row renders the identity facts alone — no fabricated path', async () => {
    const mock = archivedMocks()[0]
    if (mock === undefined) throw new Error('fixture drift: no archived row')
    // The list read settles; the FIRST row's facts fetch is held
    // mid-flight (the second row's proceeds — each row's facts are its
    // own read).
    let release!: () => void
    const hold = new Promise<void>((resolve) => {
      release = resolve
    })
    const real = ipc.commands.projectGet
    vi.spyOn(ipc.commands, 'projectGet').mockImplementationOnce((projectId: string) =>
      hold.then(() => real(projectId)),
    )
    const { wrapper } = await mountWindow()

    const row = wrapper.findAll('.scan-row')[0]
    if (row === undefined) throw new Error('no row rendered')
    // The row is here (the store's read landed), the path is not —
    // nothing renders over absent facts, and the stamp keeps its
    // date-less arm (the fact the window holds).
    expect(row.find('.scan-row-name').text()).toBe(mock.name)
    expect(row.find('.scan-row-path').exists()).toBe(false)
    expect(row.findAll('.ar-meta').map((node) => node.text())).toEqual(['Archived'])

    release()
    await flushPromises()
    expect(row.find('.scan-row-path').text()).toBe(mock.path)
    // The settled facts date the stamp — the dated wording renders
    // as the answer lands (the progressive-rendering arm). The
    // expected day is the formatter's own answer over the row's
    // stamp (the same default options the mapper used — the
    // composition pin, the round-1 P3-1).
    expect(row.findAll('.ar-meta')[0]?.text()).toBe(`Archived ${formatDate(mock.archivedAt ?? '')}`)
  })

  it('a refused facts fetch lands the envelope; the row stays with its identity facts', async () => {
    resetMockState(SOLO_PROFILE)
    const mock = archivedMocks()[0]
    if (mock === undefined) throw new Error('fixture drift: no archived row')
    // The per-row read refuses (the wire envelope); the row itself is
    // projects_list's truth and stays — the facts just never arrive.
    vi.spyOn(ipc.commands, 'projectGet').mockRejectedValueOnce(
      mockAppError('E_DB_CORRUPT', 'errors.db_corrupt', {}),
    )
    const { wrapper } = await mountWindow()

    const region = wrapper.find('.app-error')
    expect(region.exists()).toBe(true)
    expect(region.text()).toContain('E_DB_CORRUPT')
    expect(region.text()).not.toContain('Something went wrong')
    const row = wrapper.findAll('.scan-row')[0]
    if (row === undefined) throw new Error('no row rendered')
    expect(row.find('.scan-row-name').text()).toBe(mock.name)
    expect(row.find('.scan-row-path').exists()).toBe(false)
    // The row is still restorable.
    expect(row.find('.ar-restore').exists()).toBe(true)
  })
})

describe('ArchivedProjectsDialog list read (the store include_archived read, D-396 reading 1)', () => {
  it('a non-envelope facts rejection does not clear a genuine list-read envelope', async () => {
    // The store's last-good rows come from a settled opening; THIS
    // opening's read fails (its envelope lands in the region), and the
    // stale rows' facts fetches all hit wiring bugs.
    const store = useProjectsStore()
    await store.loadArchived()
    vi.spyOn(ipc.commands, 'projectsList').mockRejectedValueOnce(
      mockAppError('E_DB_CORRUPT', 'errors.db_corrupt', {}),
    )
    vi.spyOn(ipc.commands, 'projectGet').mockRejectedValue(new Error('wiring bug'))
    const { wrapper } = await mountWindow()
    await flushPromises()

    // The genuine envelope survived the non-envelope rejections (the
    // quiet posture must not overwrite it with null).
    const region = wrapper.find('.app-error')
    expect(region.exists()).toBe(true)
    expect(region.text()).toContain('E_DB_CORRUPT')
    // The last good list still renders, without fabricated facts.
    expect(wrapper.findAll('.ar-restore').length).toBeGreaterThan(0)
    expect(wrapper.find('.scan-row-path').exists()).toBe(false)
  })

  it('the rendered rows are the store archived list, in its order', async () => {
    const store = useProjectsStore()
    const mocks = archivedMocks()
    const { wrapper } = await mountWindow()

    expect(store.archived.map((row) => row.id)).toEqual(mocks.map((row) => row.id))
    expect(wrapper.findAll('.ar-restore')).toHaveLength(mocks.length)
    expect(wrapper.findAll('.scan-row-name').map((node) => node.text())).toEqual(
      mocks.map((row) => row.name),
    )
    // The active columns are not this read's concern.
    expect(store.columns).toHaveLength(0)
  })

  it('a failed list read renders the envelope; the empty claim never shows over it', async () => {
    vi.spyOn(ipc.commands, 'projectsList').mockRejectedValueOnce(
      mockAppError('E_SYNC_RUNNING', 'errors.sync_running', {}),
    )
    const { wrapper } = await mountWindow()

    const region = wrapper.find('.app-error')
    expect(region.exists()).toBe(true)
    expect(region.text()).toContain('E_SYNC_RUNNING')
    expect(region.text()).not.toContain('Something went wrong')
    // The failed read claims nothing: no rows and no empty sentence.
    expect(wrapper.find('.ar-list').attributes('hidden')).toBeDefined()
    expect(wrapper.find('.hist-empty').attributes('hidden')).toBeDefined()
    expect(wrapper.findAll('.ar-restore')).toHaveLength(0)
  })

  it('the empty claim needs a settled, successful, zero-row read', async () => {
    resetMockState(ZERO_PROFILE)
    // While the first read is in flight the window claims nothing.
    let release!: () => void
    const hold = new Promise<void>((resolve) => {
      release = resolve
    })
    const real = ipc.commands.projectsList
    vi.spyOn(ipc.commands, 'projectsList').mockImplementationOnce(
      (includeArchived: boolean | null) => hold.then(() => real(includeArchived)),
    )
    const { wrapper } = await mountWindow()
    expect(wrapper.find('.hist-empty').attributes('hidden')).toBeDefined()

    release()
    await flushPromises()
    // The settled, successful, zero-row read: the empty sentence shows
    // (UI-012's toggling), the list stays hidden.
    expect(wrapper.find('.hist-empty').attributes('hidden')).toBeUndefined()
    expect(wrapper.find('.ar-list').attributes('hidden')).toBeDefined()
  })

  it('the empty gate is opening-scoped: a re-open never claims empty before its own read speaks', async () => {
    // Opening 1: the settled, successful, zero-row read (the store's
    // archivedLoaded stays true across openings — app-scoped state).
    // The instance stays mounted (afterEach cleans it up); the second
    // opening is its own component instance.
    resetMockState(ZERO_PROFILE)
    const first = await mountWindow()
    expect(first.wrapper.find('.hist-empty').attributes('hidden')).toBeUndefined()

    // The world gains a row; opening 2's read is held mid-flight.
    const row = mockState().projects.find((candidate) => candidate.state === 'active')
    if (row === undefined) throw new Error('fixture drift: no active row')
    row.state = 'archived'
    let release!: () => void
    const hold = new Promise<void>((resolve) => {
      release = resolve
    })
    const real = ipc.commands.projectsList
    vi.spyOn(ipc.commands, 'projectsList').mockImplementationOnce(
      (includeArchived: boolean | null) => hold.then(() => real(includeArchived)),
    )
    const { wrapper } = await mountWindow()

    // The stale settled store must not speak for this opening: the
    // empty claim stays hidden while the read is in flight (the
    // round-1 P2-1).
    expect(wrapper.find('.hist-empty').attributes('hidden')).toBeDefined()

    release()
    await flushPromises()
    // The fresh read served the row — the claim never shows at all.
    expect(wrapper.find('.hist-empty').attributes('hidden')).toBeDefined()
    expect(wrapper.findAll('.ar-restore')).toHaveLength(1)
  })
})

describe('ArchivedProjectsDialog confirm gate (UI-010: nothing leaves without the confirmation)', () => {
  it('Restore opens the confirmation naming THAT row — and sends no command', async () => {
    const mocks = archivedMocks()
    const second = mocks[1]
    if (second === undefined) throw new Error('fixture drift')
    const restore = vi.spyOn(ipc.commands, 'projectRestore')
    const { wrapper } = await mountWindow()

    // The SECOND row's Restore: the confirmation must name its project
    // (a rows[0] hardcode would name the first and pass nothing here).
    restoreButtonOf(wrapper, 1).click()
    await flushPromises()

    expect(wrapper.find('button[value="restore"]').exists()).toBe(true)
    expect(confirmOf(wrapper).find('.modal-text').text()).toContain(`"${second.name}"`)
    expect(restore).not.toHaveBeenCalled()
    // Both rows are still there.
    expect(wrapper.findAll('.ar-restore')).toHaveLength(2)
  })

  it("Esc in the confirmation sends nothing and keeps the window's row", async () => {
    resetMockState(SOLO_PROFILE)
    const mock = archivedMocks()[0]
    if (mock === undefined) throw new Error('fixture drift: no archived row')
    const restore = vi.spyOn(ipc.commands, 'projectRestore')
    const { wrapper, dialog } = await mountWindow()

    // The explicit focus is the real user path (the D-299 round-0
    // lesson — click() does not reliably focus; the confirm's opener
    // restore needs the row's button focused).
    restoreButtonOf(wrapper, 0).focus()
    click(wrapper, '.ar-restore')
    await flushPromises()
    // A real Escape keydown (it bubbles to BaseModal's document-level
    // capture listener; the confirm is topmost, so it takes the key).
    const target = document.activeElement ?? document.body
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()

    expect(restore).not.toHaveBeenCalled()
    // The confirm closed; the window stayed open with the row intact,
    // and the focus is back on the row's Restore button (BaseModal's
    // opener restore).
    expect(wrapper.find('button[value="restore"]').exists()).toBe(false)
    expect(dialog.open).toBe(true)
    expect(wrapper.findAll('.ar-restore')).toHaveLength(1)
    expect(document.activeElement).toBe(restoreButtonOf(wrapper, 0))
  })

  it('a cancel keeps the list and sends nothing', async () => {
    resetMockState(SOLO_PROFILE)
    const mock = archivedMocks()[0]
    if (mock === undefined) throw new Error('fixture drift: no archived row')
    const restore = vi.spyOn(ipc.commands, 'projectRestore')
    const { wrapper } = await mountWindow()

    click(wrapper, '.ar-restore')
    await flushPromises()
    click(wrapper, 'button[value="cancel"]')
    await flushPromises()

    expect(restore).not.toHaveBeenCalled()
    expect(wrapper.find('button[value="restore"]').exists()).toBe(false)
    expect(wrapper.findAll('.ar-restore')).toHaveLength(1)
    expect(mockState().projects.find((candidate) => candidate.id === mock.id)?.state).toBe(
      'archived',
    )
  })
})

describe('ArchivedProjectsDialog restore results (the acceptance: the command and the removal)', () => {
  it('a confirmed restore calls project_restore with the row id, drops the row and reloads the active columns', async () => {
    const mock = archivedMocks()[0]
    if (mock === undefined) throw new Error('fixture drift: no archived row')
    const store = useProjectsStore()
    const restore = vi.spyOn(ipc.commands, 'projectRestore')
    const { wrapper } = await mountWindow()

    click(wrapper, '.ar-restore')
    await flushPromises()
    click(wrapper, 'button[value="restore"]')
    await flushPromises()

    // The command went out through the store action, addressed by the
    // row id.
    expect(restore).toHaveBeenCalledTimes(1)
    expect(restore).toHaveBeenCalledWith(mock.id)
    // The row left the window's list (the store's archived list).
    expect(wrapper.findAll('.ar-restore')).toHaveLength(1)
    expect(store.archived.some((row) => row.id === mock.id)).toBe(false)
    // The real mock world moved: the row is active again — and the
    // store's ACTIVE read (the action's reload) serves it to the
    // matrix.
    expect(mockState().projects.find((candidate) => candidate.id === mock.id)?.state).toBe('active')
    expect(store.columns.some((column) => column.id === mock.id)).toBe(true)
  })

  it('the restore addresses the row id: two same-named rows lose exactly the addressed one', async () => {
    const [first, second] = archivedMocks()
    if (first === undefined || second === undefined) throw new Error('fixture drift')
    first.name = 'twin-project'
    second.name = 'twin-project'
    const restore = vi.spyOn(ipc.commands, 'projectRestore')
    const { wrapper } = await mountWindow()

    click(wrapper, '.ar-restore') // the FIRST row's Restore
    await flushPromises()
    click(wrapper, 'button[value="restore"]')
    await flushPromises()

    expect(restore).toHaveBeenCalledTimes(1)
    expect(restore).toHaveBeenCalledWith(first.id)
    // Exactly one row remains, and it is the second (its path shows).
    const remaining = wrapper.findAll('.ar-restore')
    expect(remaining).toHaveLength(1)
    expect(wrapper.find('.scan-row-path').text()).toBe(second.path)
    expect(mockState().projects.find((candidate) => candidate.id === first.id)?.state).toBe(
      'active',
    )
    expect(mockState().projects.find((candidate) => candidate.id === second.id)?.state).toBe(
      'archived',
    )
  })

  it('a refused restore (E_SYNC_RUNNING) renders the envelope in the error region; the next ask clears it', async () => {
    resetMockState(SOLO_PROFILE)
    const mock = archivedMocks()[0]
    if (mock === undefined) throw new Error('fixture drift: no archived row')
    vi.spyOn(ipc.commands, 'projectRestore').mockRejectedValueOnce(
      mockAppError('E_SYNC_RUNNING', 'errors.sync_running', {}),
    )
    const { wrapper } = await mountWindow()

    // The explicit focus is the real user path (the D-299 round-0
    // lesson) — and the focus-back assertion (the round-1 P3-6) needs
    // the row's button to be the confirm's opener.
    restoreButtonOf(wrapper, 0).focus()
    click(wrapper, '.ar-restore')
    await flushPromises()
    click(wrapper, 'button[value="restore"]')
    await flushPromises()

    const region = wrapper.find('.app-error')
    expect(region.exists()).toBe(true)
    expect(region.text()).toContain('E_SYNC_RUNNING')
    expect(region.text()).not.toContain('Something went wrong')
    expect(wrapper.findAll('.ar-restore')).toHaveLength(1)
    // The refusal keeps the row and returns the focus to its button
    // (BaseModal's opener restore — the HEAD^ unknown-id pin's arm,
    // carried over when that pin retired with the payload rows).
    expect(document.activeElement).toBe(restoreButtonOf(wrapper, 0))

    // A fresh ask clears the old refusal (the region leads the window
    // until the next attempt replaces it).
    click(wrapper, '.ar-restore')
    await flushPromises()
    expect(wrapper.find('.app-error').exists()).toBe(false)
    click(wrapper, 'button[value="cancel"]')
    await flushPromises()
    expect(wrapper.find('.app-error').exists()).toBe(false)
  })

  it('a rejection that is not the wire envelope renders nothing and keeps the row (the quiet posture)', async () => {
    resetMockState(SOLO_PROFILE)
    const mock = archivedMocks()[0]
    if (mock === undefined) throw new Error('fixture drift: no archived row')
    // A wiring bug, not a presentable error: the store's guard answers
    // null, the region stays empty, nothing is lost.
    vi.spyOn(ipc.commands, 'projectRestore').mockRejectedValueOnce(new Error('wiring bug'))
    const { wrapper } = await mountWindow()

    click(wrapper, '.ar-restore')
    await flushPromises()
    click(wrapper, 'button[value="restore"]')
    await flushPromises()

    expect(wrapper.find('.app-error').exists()).toBe(false)
    expect(wrapper.findAll('.ar-restore')).toHaveLength(1)
    expect(mockState().projects.find((candidate) => candidate.id === mock.id)?.state).toBe(
      'archived',
    )
  })
})

describe('ArchivedProjectsDialog focus rule (PRJ-013…018: focus stays inside the dialog)', () => {
  it('after a restore the focus sits on the first remaining Restore button', async () => {
    const [first, second] = archivedMocks()
    if (first === undefined || second === undefined) throw new Error('fixture drift')
    const { wrapper } = await mountWindow()

    click(wrapper, '.ar-restore') // the first row's Restore
    await flushPromises()
    click(wrapper, 'button[value="restore"]')
    await flushPromises()

    const windowEl = windowElement(wrapper)
    expect(windowEl.contains(document.activeElement)).toBe(true)
    // The demo's rule (app.js ~4255): the first remaining Restore.
    expect(document.activeElement).toBe(restoreButtonOf(wrapper, 0))
    expect(wrapper.find('.scan-row-name').text()).toBe(second.name)
  })

  it('the focus stays attached while the reload runs; the hand-off lands when it settles', async () => {
    resetMockState(SOLO_PROFILE)
    const mock = archivedMocks()[0]
    if (mock === undefined) throw new Error('fixture drift: no archived row')
    const { wrapper } = await mountWindow()

    // Hold the ACTIVE reload read (the store's load() over
    // projects_list(null)); the mount read (include_archived) already
    // settled inside mountWindow.
    let release!: () => void
    const hold = new Promise<void>((resolve) => {
      release = resolve
    })
    const real = ipc.commands.projectsList
    vi.spyOn(ipc.commands, 'projectsList').mockImplementationOnce(
      (includeArchived: boolean | null) =>
        includeArchived === null ? hold.then(() => real(null)) : real(includeArchived),
    )

    // The confirmed restore: the command (real, fast) commits, then
    // the reload hangs on the held read.
    restoreButtonOf(wrapper, 0).focus()
    click(wrapper, '.ar-restore')
    await flushPromises()
    click(wrapper, 'button[value="restore"]')
    await flushPromises()

    // Mid-read: the row's own button is STILL attached (the store
    // drops the row only after the reload) and STILL focused — the
    // focus never falls to the body (the round-1 P2-2).
    expect(mockState().projects.find((candidate) => candidate.id === mock.id)?.state).toBe('active')
    expect(document.activeElement).toBe(restoreButtonOf(wrapper, 0))

    // The read settles: the row leaves, and the hand-off lands in the
    // same flush — Close (the world's last row).
    release()
    await flushPromises()
    expect(wrapper.findAll('.ar-restore')).toHaveLength(0)
    expect(document.activeElement).toBe(wrapper.find('button[value="close"]').element)
  })

  it('restoring the last row hands focus to Close and shows the empty state', async () => {
    resetMockState(SOLO_PROFILE)
    const mock = archivedMocks()[0]
    if (mock === undefined) throw new Error('fixture drift: no archived row')
    const { wrapper } = await mountWindow()

    click(wrapper, '.ar-restore')
    await flushPromises()
    click(wrapper, 'button[value="restore"]')
    await flushPromises()

    const windowEl = windowElement(wrapper)
    expect(windowEl.contains(document.activeElement)).toBe(true)
    expect(document.activeElement).toBe(wrapper.find('button[value="close"]').element)
    // UI-012's toggling: the list hides, the empty paragraph shows
    // (the restore's own success is the settled, successful, zero-row
    // read).
    expect(wrapper.find('.ar-list').attributes('hidden')).toBeDefined()
    expect(wrapper.find('.hist-empty').attributes('hidden')).toBeUndefined()
  })

  it('opening hands focus to the dialog (BaseModal contract over an async-filled list: the first focusable at open)', async () => {
    // The frozen demo focuses Close on open (app.js ~4219). D-282's
    // recorded reading ("the first row's Restore — the markup's first
    // focusable") rode on the owner payload: the rows were present at
    // mount. The store-fed world (D-396 reading 1) fills the list one
    // read later, so BaseModal's uniform opening hand-over lands on
    // the first focusable PRESENT at open — Close — and the window
    // adds no focus theft on data arrival (deviating for one window
    // would fork the landed BaseModal contract; the D-282 posture).
    if (archivedMocks().length < 2) throw new Error('fixture drift')
    const { wrapper } = await mountWindow()
    expect(document.activeElement).toBe(wrapper.find('button[value="close"]').element)
    // The focus stays inside the window's trap once the rows land.
    expect(windowElement(wrapper).contains(document.activeElement)).toBe(true)
  })
})

describe('ArchivedProjectsDialog close contract (the T-149 result union)', () => {
  it("the window's Close closes the window with the canonical 'close'", async () => {
    if (archivedMocks().length < 1) throw new Error('fixture drift: no archived row')
    const { wrapper, dialog } = await mountWindow()
    click(wrapper, 'button[value="close"]')
    await flushPromises()
    expect(dialog.open).toBe(false)
  })
})
