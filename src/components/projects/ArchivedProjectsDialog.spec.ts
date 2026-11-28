// The archived-projects window's pins (T-166, D-10, PRJ-013…018,
// UI-010): the row facts are the spec's literals (the color dot, the
// name, the path, the "Archived <date>" stamp, the origin wording),
// Restore confirms BEFORE any command leaves (UI-010), a confirmed
// restore calls project_restore with the row's id and removes exactly
// that row, and after the removal the focus stays inside the window.
// The oracles are the spec's literals, the useDialog state and the
// REAL mock backend world (the restored row flips to `active` and a
// widened read serves it so) — not the component's internals. Vitest
// runs against the mock IPC backend (vite.config.ts's env), so
// `ipc.commands` IS the mock here; the refusal arms spy one rejection
// over the facade seam, and the happy-path pins drive the REAL mock
// command — a spy only records the call, no mock implementation
// replaces it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type DOMWrapper } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import ArchivedProjectsDialog from './ArchivedProjectsDialog.vue'
import type { AppDialogs } from '../ui/app-dialogs'
import { useDialog, type Dialog } from '../ui/useDialog'
import { i18n } from '../../i18n'
import { ipc } from '../../ipc'
import { mockAppError } from '../../ipc/mock/errors'
import { mockState, resetMockState, type MockProjectRow } from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'
import type { ArchivedProject } from '../../dev/seed'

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

/** The mock's archived rows, in `sort_order` (§6.4 keeps their place). */
function archivedMocks(): MockProjectRow[] {
  return mockState()
    .projects.filter((row) => row.state === 'archived')
    .sort((a, b) => a.sortOrder - b.sortOrder)
}

/** A payload row: the id is a real mock row's (the command's address);
 * the display facts are the owner's own. */
function rowOf(mock: MockProjectRow, name: string, path: string): ArchivedProject {
  return {
    id: mock.id,
    name,
    path,
    color: 'violet',
    archivedAt: '3 Nov 2026',
    origin: 'manual',
  }
}

const mounted: VueWrapper[] = []

type ArchivedDialog = Dialog<
  AppDialogs['projects.archived']['payload'],
  AppDialogs['projects.archived']['result']
>

const mountWindow = (
  rows: readonly ArchivedProject[],
): { wrapper: VueWrapper; dialog: ArchivedDialog } => {
  const dialog = useDialog<
    AppDialogs['projects.archived']['payload'],
    AppDialogs['projects.archived']['result']
  >()
  dialog.show({ rows })
  const wrapper = mount(ArchivedProjectsDialog, {
    props: { dialog },
    global: { plugins: [i18n] },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return { wrapper, dialog }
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
  it('a row renders the palette-token color dot, the name and the path', () => {
    const { wrapper } = mountWindow([
      {
        id: 'id-1',
        name: 'old-crm',
        path: '~/projects/legacy/old-crm',
        color: 'violet',
        archivedAt: '3 Nov 2026',
        origin: 'manual',
      },
    ])
    // The dot is the DB-040 member's palette token (T-146), the demo's
    // `--c` mechanism — theme-aware, no raw hex.
    expect(wrapper.find('.proj-color').attributes('style')).toContain('var(--proj-violet)')
    expect(wrapper.find('.scan-row-name').text()).toBe('old-crm')
    expect(wrapper.find('.scan-row-path').text()).toBe('~/projects/legacy/old-crm')
  })

  it('the row carries the "Archived <date>" stamp and the manual origin wording', () => {
    const { wrapper } = mountWindow([
      {
        id: 'id-1',
        name: 'a',
        path: '~/a',
        color: 'amber',
        archivedAt: '28 Oct 2026',
        origin: 'manual',
      },
    ])
    const meta = wrapper.findAll('.ar-meta').map((node) => node.text())
    expect(meta).toEqual(['Archived 28 Oct 2026', 'Manual'])
  })

  it('a scan-found row reads "Found by scan"', () => {
    const { wrapper } = mountWindow([
      {
        id: 'id-1',
        name: 'a',
        path: '~/a',
        color: 'cyan',
        archivedAt: '3 Nov 2026',
        origin: 'scan',
      },
    ])
    expect(wrapper.findAll('.ar-meta')[1]?.text()).toBe('Found by scan')
  })

  it('the Restore button repeats the project name for screen readers', () => {
    const { wrapper } = mountWindow([
      {
        id: 'id-1',
        name: 'old-crm',
        path: '~/a',
        color: 'violet',
        archivedAt: '3 Nov 2026',
        origin: 'manual',
      },
    ])
    expect(restoreButtonOf(wrapper, 0).getAttribute('aria-label')).toBe('Restore old-crm')
  })
})

describe('ArchivedProjectsDialog confirm gate (UI-010: nothing leaves without the confirmation)', () => {
  it('Restore opens the confirmation naming THAT row — and sends no command', async () => {
    const [first, second] = archivedMocks()
    if (first === undefined || second === undefined) throw new Error('fixture drift')
    const restore = vi.spyOn(ipc.commands, 'projectRestore')
    const { wrapper } = mountWindow([
      rowOf(first, 'alpha', '~/projects/alpha'),
      rowOf(second, 'beta', '~/projects/beta'),
    ])

    // The SECOND row's Restore: the confirmation must name its project
    // (a rows[0] hardcode would name alpha and pass nothing here).
    restoreButtonOf(wrapper, 1).click()
    await flushPromises()

    expect(wrapper.find('button[value="restore"]').exists()).toBe(true)
    expect(confirmOf(wrapper).find('.modal-text').text()).toContain('"beta"')
    expect(restore).not.toHaveBeenCalled()
    // Both rows are still there.
    expect(wrapper.findAll('.ar-restore')).toHaveLength(2)
  })

  it("Esc in the confirmation sends nothing and keeps the window's row", async () => {
    const mock = archivedMocks()[0]
    if (mock === undefined) throw new Error('fixture drift: no archived row')
    const restore = vi.spyOn(ipc.commands, 'projectRestore')
    const { wrapper, dialog } = mountWindow([rowOf(mock, 'old-crm', '~/projects/legacy/old-crm')])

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
    const mock = archivedMocks()[0]
    if (mock === undefined) throw new Error('fixture drift: no archived row')
    const restore = vi.spyOn(ipc.commands, 'projectRestore')
    const { wrapper } = mountWindow([rowOf(mock, 'old-crm', '~/projects/legacy/old-crm')])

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
  it('a confirmed restore calls project_restore with the row id and removes the row', async () => {
    const mock = archivedMocks()[0]
    if (mock === undefined) throw new Error('fixture drift: no archived row')
    const restore = vi.spyOn(ipc.commands, 'projectRestore')
    const { wrapper } = mountWindow([rowOf(mock, 'old-crm', '~/projects/legacy/old-crm')])

    click(wrapper, '.ar-restore')
    await flushPromises()
    click(wrapper, 'button[value="restore"]')
    await flushPromises()

    // The command went out, addressed by the row id.
    expect(restore).toHaveBeenCalledTimes(1)
    expect(restore).toHaveBeenCalledWith(mock.id)
    // The row left the list.
    expect(wrapper.findAll('.ar-restore')).toHaveLength(0)
    // The real mock world moved: the row is active again, and the
    // mock's widened read (the test's own oracle call) serves it so.
    expect(mockState().projects.find((candidate) => candidate.id === mock.id)?.state).toBe('active')
    const widened = await ipc.commands.projectsList(true)
    expect(widened.find((entry) => entry.id === mock.id)?.state).toBe('active')
  })

  it('the restore addresses the row id: two same-named rows lose exactly the addressed one', async () => {
    const [first, second] = archivedMocks()
    if (first === undefined || second === undefined) throw new Error('fixture drift')
    const restore = vi.spyOn(ipc.commands, 'projectRestore')
    const { wrapper } = mountWindow([
      rowOf(first, 'twin-project', '~/projects/twin-a'),
      rowOf(second, 'twin-project', '~/projects/twin-b'),
    ])

    click(wrapper, '.ar-restore') // the FIRST row's Restore
    await flushPromises()
    click(wrapper, 'button[value="restore"]')
    await flushPromises()

    expect(restore).toHaveBeenCalledTimes(1)
    expect(restore).toHaveBeenCalledWith(first.id)
    // Exactly one row remains, and it is the second (its path shows).
    const remaining = wrapper.findAll('.ar-restore')
    expect(remaining).toHaveLength(1)
    expect(wrapper.find('.scan-row-path').text()).toBe('~/projects/twin-b')
    expect(mockState().projects.find((candidate) => candidate.id === first.id)?.state).toBe(
      'active',
    )
    expect(mockState().projects.find((candidate) => candidate.id === second.id)?.state).toBe(
      'archived',
    )
  })

  it('an id the backend does not know is the typed refusal — the row stays', async () => {
    // No spy: the real mock command refuses the unknown demo id, the
    // dev-gallery parity of the seed showcase.
    const { wrapper } = mountWindow([
      {
        id: '0195ae7e-8a10-7cc1-bc21-3f6d5a9e4ff0',
        name: 'old-crm',
        path: '~/a',
        color: 'violet',
        archivedAt: '3 Nov 2026',
        origin: 'manual',
      },
    ])
    click(wrapper, '.ar-restore')
    await flushPromises()
    click(wrapper, 'button[value="restore"]')
    await flushPromises()

    expect(wrapper.findAll('.ar-restore')).toHaveLength(1)
    // The error region renders the envelope: the §10 code, and the
    // title came from the catalog — NOT the fallback title (the
    // message_key itself is the mock's approximation, per
    // ipc/mock/errors.ts, so the key's exact wording is not pinned).
    const region = wrapper.find('.app-error')
    expect(region.exists()).toBe(true)
    expect(region.text()).toContain('E_VALIDATION')
    expect(region.text()).not.toContain('Something went wrong')
    // The focus is back on the row's Restore button (BaseModal's opener
    // restore) — nothing was lost.
    expect(document.activeElement).toBe(restoreButtonOf(wrapper, 0))
  })

  it('a refused restore renders the envelope in the error region; the next ask clears it', async () => {
    const mock = archivedMocks()[0]
    if (mock === undefined) throw new Error('fixture drift: no archived row')
    vi.spyOn(ipc.commands, 'projectRestore').mockRejectedValueOnce(
      mockAppError('E_SYNC_RUNNING', 'errors.sync_running', {}),
    )
    const { wrapper } = mountWindow([rowOf(mock, 'old-crm', '~/projects/legacy/old-crm')])

    click(wrapper, '.ar-restore')
    await flushPromises()
    click(wrapper, 'button[value="restore"]')
    await flushPromises()

    const region = wrapper.find('.app-error')
    expect(region.exists()).toBe(true)
    expect(region.text()).toContain('E_SYNC_RUNNING')
    expect(region.text()).not.toContain('Something went wrong')
    expect(wrapper.findAll('.ar-restore')).toHaveLength(1)

    // A fresh ask clears the old refusal (the region leads the window
    // until the next attempt replaces it).
    click(wrapper, '.ar-restore')
    await flushPromises()
    expect(wrapper.find('.app-error').exists()).toBe(false)
    click(wrapper, 'button[value="cancel"]')
    await flushPromises()
    expect(wrapper.find('.app-error').exists()).toBe(false)
  })
})

describe('ArchivedProjectsDialog focus rule (PRJ-013…018: focus stays inside the dialog)', () => {
  it('after a restore the focus sits on the first remaining Restore button', async () => {
    const [first, second] = archivedMocks()
    if (first === undefined || second === undefined) throw new Error('fixture drift')
    const { wrapper } = mountWindow([
      rowOf(first, 'alpha', '~/projects/alpha'),
      rowOf(second, 'beta', '~/projects/beta'),
    ])

    click(wrapper, '.ar-restore') // the first row's Restore
    await flushPromises()
    click(wrapper, 'button[value="restore"]')
    await flushPromises()

    const windowEl = windowElement(wrapper)
    expect(windowEl.contains(document.activeElement)).toBe(true)
    // The demo's rule (app.js ~4255): the first remaining Restore.
    expect(document.activeElement).toBe(restoreButtonOf(wrapper, 0))
    expect(wrapper.find('.scan-row-name').text()).toBe('beta')
  })

  it('restoring the last row hands focus to Close and shows the empty state', async () => {
    const mock = archivedMocks()[0]
    if (mock === undefined) throw new Error('fixture drift: no archived row')
    const { wrapper } = mountWindow([rowOf(mock, 'old-crm', '~/projects/legacy/old-crm')])

    click(wrapper, '.ar-restore')
    await flushPromises()
    click(wrapper, 'button[value="restore"]')
    await flushPromises()

    const windowEl = windowElement(wrapper)
    expect(windowEl.contains(document.activeElement)).toBe(true)
    expect(document.activeElement).toBe(wrapper.find('button[value="close"]').element)
    // UI-012's toggling: the list hides, the empty paragraph shows.
    expect(wrapper.find('.ar-list').attributes('hidden')).toBeDefined()
    expect(wrapper.find('.hist-empty').attributes('hidden')).toBeUndefined()
  })

  it("opening hands focus to the first row's Restore button (BaseModal's first-focusable contract)", () => {
    // The frozen demo focuses Close on open (app.js ~4219); the window
    // keeps BaseModal's uniform opening contract — the dialog's first
    // focusable, which for this markup (the list leads the actions
    // row) is the first row's Restore, the primary action. The
    // deviation is D-282's recorded reading.
    const [first, second] = archivedMocks()
    if (first === undefined || second === undefined) throw new Error('fixture drift')
    const { wrapper } = mountWindow([
      rowOf(first, 'alpha', '~/projects/alpha'),
      rowOf(second, 'beta', '~/projects/beta'),
    ])
    expect(document.activeElement).toBe(restoreButtonOf(wrapper, 0))
  })
})

describe('ArchivedProjectsDialog close contract (the T-149 result union)', () => {
  it("the window's Close closes the window with the canonical 'close'", async () => {
    const mock = archivedMocks()[0]
    if (mock === undefined) throw new Error('fixture drift: no archived row')
    const { wrapper, dialog } = mountWindow([rowOf(mock, 'old-crm', '~/projects/legacy/old-crm')])
    click(wrapper, 'button[value="close"]')
    await flushPromises()
    expect(dialog.open).toBe(false)
    expect(dialog.result).toBe('close')
  })
})
