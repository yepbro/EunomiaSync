// The manual-add flow's component tests (T-157): PRJ-001's four AC
// cases — repository root (the happy add), subfolder (the PRJ-003/D-08
// root offer), adding again (the duplicate message), non-Git folder
// (the typed E_NOT_A_REPO refusal) — plus the DB-015 archived-duplicate
// restore offer, the §6.9 write-access warning, the §11.3 shortcut and
// its any-dialog-open gate, the re-entrancy guard, and the T-160
// settings seam.
//
// The tests drive the REAL shell (mountApp: the toolbar entry, the
// shortcut listener, the dialogs, the region) over the REAL mock
// backend (VITE_IPC_MOCK is always on in Vitest): the mock answers the
// arms it can produce (added, duplicate_active, archived_duplicate,
// the SEC-003 empty-path refusal). Two arms need a filesystem the mock
// does not model — `repo_root_offered` and `E_NOT_A_REPO` (the mock's
// own documented limits) — so those tests stub the facade's commands
// object at runtime (the App.spec idiom: no module mocks), SYNTHESIZING
// only the one arm under test and delegating everything else to the
// captured original (never re-entering the replaced property — the
// D-272 spy rule, honored without spyOn: `real` is captured before the
// assignment and called unbound, sound because the mock commands read
// no `this`).
//
// The oracles are the spec literals, not the implementation: the four
// PRJ-001 cases' wording, DB-015's restore offer, §6.9's warning, the
// §11.3 gate sentence ("do not fire while any dialog is open"), and
// the §7.10 envelope shape the AppErrorAlert renders by message_key.
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { mountApp } from '../../mount-app'
import { ipc } from '../../ipc'
import { useProjectsStore } from '../../stores/projects/store'
import { mockState, resetMockState } from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'
import { i18n } from '../../i18n'
import { useAddProjectFlow } from './useAddProjectFlow'
import type { AddedProjectWire, ProjectAddResultWire } from '../../ipc/contract'

/** A small pinned world: 4 projects (last one archived), 3 instructions. */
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

beforeEach(() => {
  setActivePinia(createPinia())
  resetMockState(PROFILE)
})

// The flow specs mount ATTACHED (the native <dialog> windows' form
// method="dialog" submission needs a connected tree) — so every mount
// is unmounted here, the BaseModal.spec pattern: a failed assertion
// must not leak the tree into document.body, and an unmount tears any
// still-open dialog out of BaseModal's module-level registry.
const mounted: VueWrapper[] = []
const mountShell = async (): Promise<VueWrapper> => {
  const shell = await mountApp({ attach: true })
  mounted.push(shell)
  return shell
}

afterEach(() => {
  for (const shell of mounted.splice(0)) shell.unmount()
})

/** The toolbar's "+ Add project" button (the mock-up's label, UI-001). */
const addButton = async (shell: Awaited<ReturnType<typeof mountApp>>) => {
  const button = shell
    .findAll('header.toolbar button')
    .find((candidate) => candidate.text() === '+ Add project')
  expect(button, 'the toolbar Add-project button must exist').toBeDefined()
  return button!
}

/** The §11.3 Add-project shortcut, delivered the way the OS does. */
const pressShortcut = (modifiers: { ctrl?: boolean; meta?: boolean } = {}): void => {
  window.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'N',
      shiftKey: true,
      ctrlKey: modifiers.ctrl ?? false,
      metaKey: modifiers.meta ?? false,
    }),
  )
}

/** The settings window in the shell's dialog stack (the S1 tail's
 * window, opened by the T-160 opener) — found by its title, not by
 * stack position (other windows may sit above it). */
const settingsDialogOf = (shell: VueWrapper): DOMWrapper<Element> => {
  const found = shell
    .findAll('dialog.modal')
    .find((node) => node.find('h2').text() === 'Project settings')
  if (found === undefined) throw new Error('the settings window is not open')
  return found
}

/** Closes the settings window through its Cancel (the user's way back
 * after inspecting the added entry). */
const closeSettings = async (shell: VueWrapper): Promise<void> => {
  ;(
    settingsDialogOf(shell).find('.modal-actions button.btn-ghost').element as HTMLButtonElement
  ).click()
  await flushPromises()
}

describe('the manual-add flow through the shell (T-157, PRJ-001)', () => {
  it('AC repository root: the toolbar entry adds the picked folder, refreshes the columns, shows no error', async () => {
    const shell = await mountShell()
    const store = useProjectsStore()
    const before = mockState().projects.length

    await (await addButton(shell)).trigger('click')
    await flushPromises()

    // The mock's pick is deterministic: /home/dev/repos/picked-project-<size>,
    // so the row it created is knowable without mirroring the command.
    expect(mockState().projects).toHaveLength(before + 1)
    const added = mockState().projects[mockState().projects.length - 1]!
    expect(added.path).toBe(`/home/dev/repos/picked-project-${before}`)
    // The store re-read (the T-153 seam): the new row is a column.
    expect(store.columns.some((column) => column.name === added.name)).toBe(true)
    // No refusal, no warning; the S1 tail's window is the one window
    // open — the T-160 opener, carrying the added row's facts.
    expect(shell.find('.app-error').exists()).toBe(false)
    expect(shell.find('.add-warning').exists()).toBe(false)
    expect(shell.findAll('dialog.modal')).toHaveLength(1)
    const settings = settingsDialogOf(shell)
    expect(settings.find('input.ps-input').element as HTMLInputElement).toHaveProperty(
      'value',
      added.name,
    )
    expect(settings.find('.ps-path').text()).toBe(added.path)
  })

  it('AC subfolder: the repo-root offer names the root; confirming re-sends the SAME picked path with the flag (PRJ-003, D-08, D-100)', async () => {
    const shell = await mountShell()
    const real = ipc.commands.projectAddManual
    const calls: Array<[string, boolean | null]> = []
    // The mock cannot produce the arm (no filesystem): synthesize ONLY
    // the offer, delegate the confirmed retry to the captured original.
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
      await (await addButton(shell)).trigger('click')
      await flushPromises()

      // The offer window (the shared renderer): the title and the two
      // paths — the picked folder and the offered root.
      expect(shell.findAll('dialog.modal')).toHaveLength(1)
      expect(shell.find('dialog.modal h2').text()).toBe('Add the repository root?')
      const line = shell.find('dialog.modal .modal-text').text()
      expect(line).toContain(`/home/dev/repos/picked-project-${mockState().projects.length}`)
      expect(line).toContain('/home/dev/repos/the-real-root')
      expect(mockState().projects).toHaveLength(4) // nothing written by the offer

      ;(shell.find('dialog.modal button[value="confirm"]').element as HTMLButtonElement).click()
      await flushPromises()

      // The retry: the SAME picked path, now with the flag; the mock's
      // delegated answer adds the row. The pick answered
      // picked-project-4 (the pinned world's size at pick time). The
      // successful add opens the settings window (the T-160 tail).
      expect(calls).toHaveLength(2)
      expect(calls[1]).toEqual(['/home/dev/repos/picked-project-4', true])
      expect(mockState().projects).toHaveLength(5)
      expect(shell.findAll('dialog.modal')).toHaveLength(1)
      expect(settingsDialogOf(shell).find('h2').text()).toBe('Project settings')
    } finally {
      ipc.commands.projectAddManual = real
    }
  })

  it('AC subfolder, cancel arm: cancelling the root offer writes nothing and ends the flow', async () => {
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
      await (await addButton(shell)).trigger('click')
      await flushPromises()
      ;(shell.find('dialog.modal button[value="cancel"]').element as HTMLButtonElement).click()
      await flushPromises()

      expect(calls).toHaveLength(1) // no retry
      expect(mockState().projects).toHaveLength(4) // nothing written
      expect(shell.findAll('dialog.modal').length).toBe(0)
    } finally {
      ipc.commands.projectAddManual = real
    }
  })

  it('AC adding again: the duplicate message names the project and path; nothing is written twice', async () => {
    const shell = await mountShell()
    const real = ipc.commands.dialogPickFolder
    // The mock's pick always answers a fresh path; pin ONE path so the
    // second ask hits the duplicate arm (the stub is the model of the
    // user re-picking the same folder).
    ipc.commands.dialogPickFolder = async () => '/home/dev/src/dupe-repo'
    try {
      await (await addButton(shell)).trigger('click')
      await flushPromises()
      expect(mockState().projects).toHaveLength(5)
      // The first add opened the settings window (the T-160 tail); the
      // user closes it before adding again.
      await closeSettings(shell)

      await (await addButton(shell)).trigger('click')
      await flushPromises()

      // "If the path is already registered, a message is shown."
      expect(shell.findAll('dialog.modal')).toHaveLength(1)
      expect(shell.find('dialog.modal h2').text()).toBe('Project already tracked')
      const line = shell.find('dialog.modal .modal-text').text()
      expect(line).toContain('dupe-repo')
      expect(line).toContain('/home/dev/src/dupe-repo')
      expect(mockState().projects).toHaveLength(5) // the store stays untouched

      ;(shell.find('dialog.modal button[value="confirm"]').element as HTMLButtonElement).click()
      await flushPromises()
      expect(shell.findAll('dialog.modal').length).toBe(0)
    } finally {
      ipc.commands.dialogPickFolder = real
    }
  })

  it('DB-015: adding an archived path offers the restore; confirming restores through project_restore and refreshes', async () => {
    const shell = await mountShell()
    const store = useProjectsStore()
    const archived = mockState().projects.find((row) => row.state === 'archived')
    expect(archived, 'the pinned world carries one archived row').toBeDefined()
    const real = ipc.commands.dialogPickFolder
    ipc.commands.dialogPickFolder = async () => archived!.path
    try {
      await (await addButton(shell)).trigger('click')
      await flushPromises()

      // The offer is the landed RestoreProjectDialog (the T-166 idiom).
      expect(shell.findAll('dialog.modal')).toHaveLength(1)
      expect(shell.find('dialog.modal h2').text()).toBe('Restore project')
      expect(shell.find('dialog.modal .modal-text').text()).toContain(archived!.name)

      ;(shell.find('dialog.modal button[value="restore"]').element as HTMLButtonElement).click()
      await flushPromises()

      // The row came back active and the columns were re-read.
      expect(mockState().projects.find((row) => row.id === archived!.id)?.state).toBe('active')
      expect(store.columns.some((column) => column.name === archived!.name)).toBe(true)
      expect(shell.findAll('dialog.modal').length).toBe(0)
      expect(shell.find('.app-error').exists()).toBe(false)
    } finally {
      ipc.commands.dialogPickFolder = real
    }
  })

  it('DB-015, refusal arm: a refused restore closes the offer and shows the §7.10 envelope in the region (UI-011)', async () => {
    const shell = await mountShell()
    const archived = mockState().projects.find((row) => row.state === 'archived')!
    const realPick = ipc.commands.dialogPickFolder
    const realRestore = ipc.commands.projectRestore
    ipc.commands.dialogPickFolder = async () => archived.path
    ipc.commands.projectRestore = () =>
      Promise.reject({
        code: 'E_DB_LOCKED',
        message_key: 'errors.db_locked',
        params: {},
        details: null,
      })
    try {
      await (await addButton(shell)).trigger('click')
      await flushPromises()
      ;(shell.find('dialog.modal button[value="restore"]').element as HTMLButtonElement).click()
      await flushPromises()

      // The offer closed; the refusal renders OUTSIDE the dialog stack.
      expect(shell.findAll('dialog.modal').length).toBe(0)
      expect(shell.find('.app-error').exists()).toBe(true)
      expect(shell.find('.app-error').text()).toContain('E_DB_LOCKED')
      // The row stays archived (the restore did not happen).
      expect(mockState().projects.find((row) => row.id === archived.id)?.state).toBe('archived')
    } finally {
      ipc.commands.dialogPickFolder = realPick
      ipc.commands.projectRestore = realRestore
    }
  })

  it('AC non-Git folder: the E_NOT_A_REPO refusal renders by its message_key, with code, path and action (UI-011)', async () => {
    const shell = await mountShell()
    const real = ipc.commands.projectAddManual
    ipc.commands.projectAddManual = () =>
      Promise.reject({
        code: 'E_NOT_A_REPO',
        message_key: 'errors.not_a_repo',
        params: { path: '/home/dev/plain-folder' },
        details: null,
      })
    try {
      await (await addButton(shell)).trigger('click')
      await flushPromises()

      const alert = shell.find('.app-error')
      expect(alert.exists()).toBe(true)
      // The localized message_key text — not the fallback title.
      expect(alert.text()).toContain('The selected folder is not a Git repository')
      expect(alert.text()).not.toContain('Something went wrong')
      // Why (the code) and where (the params.path row) and what to do.
      expect(alert.text()).toContain('E_NOT_A_REPO')
      expect(alert.text()).toContain('/home/dev/plain-folder')
      expect(alert.text()).toContain('Pick the repository root')
    } finally {
      ipc.commands.projectAddManual = real
    }
  })

  it('a rejection that is not the §7.10 envelope marks nothing (the wiring-bug posture)', async () => {
    const shell = await mountShell()
    const real = ipc.commands.projectAddManual
    ipc.commands.projectAddManual = () => Promise.reject(new Error('boom'))
    try {
      await (await addButton(shell)).trigger('click')
      await flushPromises()
      expect(shell.find('.app-error').exists()).toBe(false)
      // The shell keeps all its regions.
      expect(shell.find('header.toolbar').exists()).toBe(true)
      expect(shell.find('main.matrix-wrap').exists()).toBe(true)
    } finally {
      ipc.commands.projectAddManual = real
    }
  })

  it('§6.9: the write-access warning shows for a refused probe, and the project stays added', async () => {
    const shell = await mountShell()
    const real = ipc.commands.projectAddManual
    // The mock always answers write_access_warning: null (no probe);
    // this test synthesizes the refused verdict over the delegated
    // real add — the row exists, the answer carries the class.
    ipc.commands.projectAddManual = async (path, acceptRepoRoot) => {
      const answer = await real(path, acceptRepoRoot)
      if (answer.project !== null) {
        answer.project = { ...answer.project, write_access_warning: 'folder_not_writable' }
      }
      return answer
    }
    try {
      await (await addButton(shell)).trigger('click')
      await flushPromises()

      const banner = shell.find('.add-warning')
      expect(banner.exists()).toBe(true)
      expect(banner.text()).toContain('picked-project-4')
      expect(banner.text()).toContain('not writable')
      // Not an error: the project IS added (§6.9 "warning").
      expect(shell.find('.app-error').exists()).toBe(false)
      expect(mockState().projects).toHaveLength(5)
    } finally {
      ipc.commands.projectAddManual = real
    }
  })

  it('§6.9: an unknown D-094 class still warns, in the fallback words', async () => {
    const shell = await mountShell()
    const real = ipc.commands.projectAddManual
    ipc.commands.projectAddManual = async (path, acceptRepoRoot) => {
      const answer = await real(path, acceptRepoRoot)
      if (answer.project !== null) {
        answer.project = { ...answer.project, write_access_warning: 'some_future_class' }
      }
      return answer
    }
    try {
      await (await addButton(shell)).trigger('click')
      await flushPromises()
      const banner = shell.find('.add-warning')
      expect(banner.exists()).toBe(true)
      expect(banner.text()).toContain('may not be writable')
    } finally {
      ipc.commands.projectAddManual = real
    }
  })

  it('§6.9: a writable (or unprovable — null) probe shows no warning (D-090)', async () => {
    const shell = await mountShell()
    await (await addButton(shell)).trigger('click')
    await flushPromises()
    expect(shell.find('.add-warning').exists()).toBe(false)
  })

  it('the next start clears the region facts of the previous attempt', async () => {
    const shell = await mountShell()
    const real = ipc.commands.projectAddManual
    ipc.commands.projectAddManual = () =>
      Promise.reject({
        code: 'E_NOT_A_REPO',
        message_key: 'errors.not_a_repo',
        params: { path: '/home/dev/plain-folder' },
        details: null,
      })
    try {
      await (await addButton(shell)).trigger('click')
      await flushPromises()
      expect(shell.find('.app-error').exists()).toBe(true)

      ipc.commands.projectAddManual = real
      await (await addButton(shell)).trigger('click')
      await flushPromises()
      expect(shell.find('.app-error').exists()).toBe(false)
    } finally {
      ipc.commands.projectAddManual = real
    }
  })

  it('a cancelled pick (null) asks nothing and shows nothing', async () => {
    const shell = await mountShell()
    const realPick = ipc.commands.dialogPickFolder
    const realAdd = ipc.commands.projectAddManual
    const addCalls: unknown[] = []
    ipc.commands.dialogPickFolder = async () => null
    ipc.commands.projectAddManual = (path, acceptRepoRoot) => {
      addCalls.push([path, acceptRepoRoot])
      return realAdd(path, acceptRepoRoot)
    }
    try {
      await (await addButton(shell)).trigger('click')
      await flushPromises()
      expect(addCalls).toHaveLength(0)
      expect(mockState().projects).toHaveLength(4)
      expect(shell.find('.app-error').exists()).toBe(false)
    } finally {
      ipc.commands.dialogPickFolder = realPick
      ipc.commands.projectAddManual = realAdd
    }
  })

  it('the pick Err arm hits the region: the backend cannot resolve the picked folder (§7.10, UI-011)', async () => {
    const shell = await mountShell()
    const realPick = ipc.commands.dialogPickFolder
    const realAdd = ipc.commands.projectAddManual
    const addCalls: unknown[] = []
    // The real command refuses when the picked folder cannot be
    // canonicalized (the drive went away — DB-032 allows removable
    // drives); the mock never rejects (its documented limit), so the
    // stub synthesizes the refusal.
    ipc.commands.dialogPickFolder = () =>
      Promise.reject({
        code: 'E_PROJECT_UNAVAILABLE',
        message_key: 'errors.project_unavailable',
        params: { path: '/mnt/usb/vanished-repo' },
        details: null,
      })
    ipc.commands.projectAddManual = (path, acceptRepoRoot) => {
      addCalls.push([path, acceptRepoRoot])
      return realAdd(path, acceptRepoRoot)
    }
    try {
      await (await addButton(shell)).trigger('click')
      await flushPromises()

      const alert = shell.find('.app-error')
      expect(alert.exists()).toBe(true)
      expect(alert.text()).toContain('The project folder cannot be reached')
      expect(alert.text()).toContain('E_PROJECT_UNAVAILABLE')
      expect(alert.text()).toContain('/mnt/usb/vanished-repo')
      // No follow-up ask: the flow ended at the pick.
      expect(addCalls).toHaveLength(0)
    } finally {
      ipc.commands.dialogPickFolder = realPick
      ipc.commands.projectAddManual = realAdd
    }
  })

  it('a non-envelope pick rejection marks nothing (the wiring-bug posture, the pick seam too)', async () => {
    const shell = await mountShell()
    const realPick = ipc.commands.dialogPickFolder
    ipc.commands.dialogPickFolder = () => Promise.reject(new Error('boom'))
    try {
      await (await addButton(shell)).trigger('click')
      await flushPromises()
      expect(shell.find('.app-error').exists()).toBe(false)
      expect(mockState().projects).toHaveLength(4)
    } finally {
      ipc.commands.dialogPickFolder = realPick
    }
  })

  it('a second start while an offer tail is live is ignored — the guard covers the offer resolution too', async () => {
    const shell = await mountShell()
    const realPick = ipc.commands.dialogPickFolder
    const realAdd = ipc.commands.projectAddManual
    let pickCalls = 0
    ipc.commands.dialogPickFolder = async () => {
      pickCalls += 1
      return '/home/dev/src/tail-repo'
    }
    // The flagged retry (the confirm's follow-up) never settles: the
    // tail is live while the offer dialog is already CLOSED — exactly
    // the window the §11.3 gate no longer covers.
    ipc.commands.projectAddManual = (_path, acceptRepoRoot) => {
      if (acceptRepoRoot === null) {
        return Promise.resolve({
          outcome: 'repo_root_offered',
          project: null,
          offered_root: '/home/dev/repos/the-real-root',
          existing: null,
        })
      }
      return new Promise(() => {})
    }
    try {
      await (await addButton(shell)).trigger('click')
      await flushPromises()
      expect(pickCalls).toBe(1)
      ;(shell.find('dialog.modal button[value="confirm"]').element as HTMLButtonElement).click()
      await flushPromises()
      expect(shell.findAll('dialog.modal').length).toBe(0) // the gate is open again

      pressShortcut({ ctrl: true })
      await flushPromises()
      // The tail holds the guard: no second pick.
      expect(pickCalls).toBe(1)
    } finally {
      ipc.commands.dialogPickFolder = realPick
      ipc.commands.projectAddManual = realAdd
    }
  })

  it('an unknown outcome rejects class-only through the fire-and-forget seam (rule 8, D-452)', async () => {
    // The four-outcome vocabulary is the wire contract; a drifted
    // literal must throw (the D-272 posture) and its text must not
    // cross into the diagnostic. The rejection lands on the D-435
    // helper: `console.error('a fire-and-forget promise rejected', reason)`.
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const real = ipc.commands.projectAddManual
    ipc.commands.projectAddManual = () =>
      Promise.resolve({ outcome: 'bogus' } as unknown as ProjectAddResultWire)
    try {
      const shell = await mountShell()
      await (await addButton(shell)).trigger('click')
      await flushPromises()
      const rejection = errorSpy.mock.calls.find(
        ([tag, reason]) =>
          tag === 'a fire-and-forget promise rejected' &&
          reason instanceof Error &&
          (reason as Error).message === 'project_add_manual answered an unknown outcome',
      )
      expect(rejection, 'the drifted outcome must reject through the seam').toBeDefined()
    } finally {
      ipc.commands.projectAddManual = real
      errorSpy.mockRestore()
    }
  })
})

describe('the §11.3 Add-project shortcut (T-157)', () => {
  it('the shortcut entry runs the flow', async () => {
    // One entry pin on the test platform's modifier: since T-151 the
    // Ctrl/Cmd normalization (both platform branches) is the shortcut
    // layer's own pin (useShortcuts.spec.ts), and the layer fires only
    // the platform modifier — the old both-modifiers press here would
    // pin the leniency T-157's direct handler had and the layer drops.
    const shell = await mountShell()
    pressShortcut({ ctrl: true })
    await flushPromises()
    expect(mockState().projects).toHaveLength(5)
    expect(shell.find('.app-error').exists()).toBe(false)
  })

  it('does not fire while any dialog is open, and fires again once it closed (the §11.3 gate)', async () => {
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
      pressShortcut({ ctrl: true })
      await flushPromises()
      expect(calls).toHaveLength(1)
      expect(shell.findAll('dialog.modal')).toHaveLength(1) // the offer is open

      // The gate: the shortcut is a library shortcut (§11.3) — while
      // ANY dialog is open (this offer included) it must not fire.
      pressShortcut({ ctrl: true })
      await flushPromises()
      expect(calls).toHaveLength(1)

      ;(shell.find('dialog.modal button[value="cancel"]').element as HTMLButtonElement).click()
      await flushPromises()
      expect(shell.findAll('dialog.modal').length).toBe(0)

      pressShortcut({ ctrl: true })
      await flushPromises()
      expect(calls).toHaveLength(2)
    } finally {
      ipc.commands.projectAddManual = real
    }
  })

  it('a second start while a run is live is ignored (the pick is not a dialog — the guard is the own one)', async () => {
    const shell = await mountShell()
    const realPick = ipc.commands.dialogPickFolder
    const realAdd = ipc.commands.projectAddManual
    let pickCalls = 0
    ipc.commands.dialogPickFolder = async () => {
      pickCalls += 1
      return '/home/dev/src/busy-repo'
    }
    // A command that never settles: the run stays live for the test.
    ipc.commands.projectAddManual = () => new Promise(() => {})
    try {
      await (await addButton(shell)).trigger('click')
      await flushPromises()
      pressShortcut({ ctrl: true })
      await flushPromises()
      pressShortcut({ ctrl: true })
      await flushPromises()
      expect(pickCalls).toBe(1)
    } finally {
      ipc.commands.dialogPickFolder = realPick
      ipc.commands.projectAddManual = realAdd
    }
  })
})

describe('the T-160 settings seam (the composable contract, the S1 tail)', () => {
  it('every catalog key the flow composes resolves — a typo would leak the raw key path into the UI', () => {
    // The i18n raw-text gate scans .vue sources only; this composable
    // is the first useI18n consumer in a .ts module, so its keys are
    // pinned here: te() plus the not-the-key guard on every literal
    // the flow asks for (the four offer/notice labels included).
    const keys = [
      'projects.add.context',
      'projects.add.rootOffer.title',
      'projects.add.rootOffer.text',
      'projects.add.rootOffer.confirm',
      'projects.add.rootOffer.cancel',
      'projects.add.duplicate.title',
      'projects.add.duplicate.text',
      'projects.add.duplicate.ok',
      'projects.add.duplicate.close',
      'projects.add.warning.folder_not_writable',
      'projects.add.warning.file_read_only',
      'projects.add.warning.fallback',
    ]
    const { t, te } = i18n.global
    for (const key of keys) {
      expect(te(key), `missing from the catalog: ${key}`).toBe(true)
      expect(t(key), `raw key leaked through: ${key}`).not.toBe(key)
    }
  })

  it('after a successful add the seam is called once with the created row wire facts', async () => {
    // A bare harness: the composable is the subject, the seam is the
    // observation point. App.vue passes no seam yet (T-160's record).
    let seen: AddedProjectWire[] = []
    let start: (() => void) | null = null
    const Harness = defineComponent({
      setup() {
        const flow = useAddProjectFlow({
          openSettings: (added) => {
            seen = [...seen, added]
          },
        })
        start = flow.start
        return () => null
      },
    })
    const wrapper = mount(Harness, { global: { plugins: [i18n, createPinia()] } })
    start!()
    await flushPromises()

    expect(seen).toHaveLength(1)
    expect(seen[0]!.name).toBe('picked-project-4')
    expect(seen[0]!.added_via).toBe('manual')
    expect(seen[0]!.write_access_warning).toBeNull()
    wrapper.unmount()
  })

  it('a refused add calls the seam never', async () => {
    const real = ipc.commands.projectAddManual
    let seen = 0
    let start: (() => void) | null = null
    const Harness = defineComponent({
      setup() {
        const flow = useAddProjectFlow({ openSettings: () => void (seen += 1) })
        start = flow.start
        return () => null
      },
    })
    ipc.commands.projectAddManual = () =>
      Promise.reject({
        code: 'E_NOT_A_REPO',
        message_key: 'errors.not_a_repo',
        params: { path: '/home/dev/plain-folder' },
        details: null,
      })
    try {
      const wrapper = mount(Harness, { global: { plugins: [i18n, createPinia()] } })
      start!()
      await flushPromises()
      expect(seen).toBe(0)
      wrapper.unmount()
    } finally {
      ipc.commands.projectAddManual = real
    }
  })
})
