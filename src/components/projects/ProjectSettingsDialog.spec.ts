// The project settings window's pins (T-160, PRJ-008/009/011/021,
// §6.9): the acceptance's four facts — the path cannot be changed (no
// control carries it), an invalid field does not save, the Copy
// feedback lives 1.5 s, Enter saves — plus the window's other spec
// facts: the live label chip, the description counter, the palette
// radios, the derived names following the drafted base file, the
// position selects disabled while their Include flag is off, the
// duplicate-name warning that never blocks (D-201 point 2), the
// scheme-conditional blocks, the never-synced wording (OUT-020), the
// §7.10 refusal in the error region, and the post-save columns re-read
// (D-201 point 7: the header refresh is the UI re-reading
// projects_list).
//
// The oracles are the spec's literals, the useDialog state, the REAL
// mock backend world (the save drives the real `projectUpdate`; a spy
// records the call without replacing it) and the projects store's
// columns — not the component's internals. Vitest runs against the
// mock IPC backend (vite.config.ts's env).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import ProjectSettingsDialog from './ProjectSettingsDialog.vue'
import type { AppDialogs } from '../ui/app-dialogs'
import { useDialog, type Dialog } from '../ui/useDialog'
import { i18n } from '../../i18n'
import { ipc } from '../../ipc'
import { mockAppError } from '../../ipc/mock/errors'
import { mockState, resetMockState, type MockProjectRow } from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'
import { PROJECT_COLORS, type ProjectColor } from '../../lib/project-colors'
import { useProjectsStore } from '../../stores/projects/store'
import type { ProjectSettingsFacts } from './settings-facts'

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

/** The window's payload facts for a mock row — the row IS the stored
 * truth the wire would serve; the stamp starts null (never synced). */
function factsOfRow(
  row: MockProjectRow,
  overrides: Partial<ProjectSettingsFacts> = {},
): ProjectSettingsFacts {
  return {
    id: row.id,
    name: row.name,
    label: row.label,
    color: row.color as ProjectColor,
    description: '',
    path: row.path,
    origin: row.addedVia,
    scheme: row.scheme,
    baseFile: row.baseName,
    extraLocal: row.extraLocalEnabled,
    extraLocalPos: row.extraLocalPosition,
    extraProject: row.extraProjectEnabled,
    extraProjectPos: row.extraProjectPosition,
    syncedAt: null,
    ...overrides,
  }
}

const mounted: VueWrapper[] = []

/** The ONE Pinia instance per test: the dialog's store and the test's
 * store reads must be the same instance, so beforeEach creates it,
 * sets it active, and the mount rides the same object. */
let pinia: ReturnType<typeof createPinia>

type SettingsDialog = Dialog<
  AppDialogs['projects.settings']['payload'],
  AppDialogs['projects.settings']['result']
>

const mountWindow = (
  facts: ProjectSettingsFacts,
): { wrapper: VueWrapper; dialog: SettingsDialog } => {
  const dialog = useDialog<
    AppDialogs['projects.settings']['payload'],
    AppDialogs['projects.settings']['result']
  >()
  dialog.show({ project: facts })
  const wrapper = mount(ProjectSettingsDialog, {
    props: { dialog },
    global: { plugins: [i18n, pinia] },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return { wrapper, dialog }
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

/** A real click (the house idiom for dialog buttons). */
const click = (wrapper: VueWrapper, selector: string): void => {
  const el = wrapper.find(selector).element
  if (!(el instanceof HTMLButtonElement)) throw new Error(`no button at ${selector}`)
  el.click()
}

/** The General panel's first two text inputs: name, then label. */
const nameInput = (wrapper: VueWrapper): DOMWrapper<HTMLInputElement> =>
  wrapper.find('input.ps-input')

const labelInput = (wrapper: VueWrapper): DOMWrapper<HTMLInputElement> =>
  wrapper.findAll('input.ps-input')[1] as DOMWrapper<HTMLInputElement>

const descriptionArea = (wrapper: VueWrapper): DOMWrapper<HTMLTextAreaElement> =>
  wrapper.find('textarea.ps-textarea')

describe('the read-only facts (PRJ-008 AC: the path cannot be changed)', () => {
  it('the path, origin and last-sync rows render as text and no control carries the path', () => {
    const row = firstActiveRow()
    const { wrapper } = mountWindow(factsOfRow(row))
    // The facts render where the mock-up shows them (the wording is
    // the row's own origin).
    expect(wrapper.find('.ps-path').text()).toBe(row.path)
    expect(wrapper.find('.ps-readonly').text()).toContain(
      row.addedVia === 'manual' ? 'Manual' : 'Found by scan',
    )
    expect(wrapper.find('.ps-readonly').text()).toContain('Never')
    // …and NO editable control holds the path (the AC's oracle: there
    // is no surface a path could ride).
    for (const control of wrapper.findAll('input, textarea, select')) {
      const value = (control.element as HTMLInputElement).value ?? ''
      const what = control.attributes('class') ?? control.element.tagName
      expect(value, `${what} carries the path`).not.toBe(row.path)
    }
  })

  it('a last-sync stamp renders through the payload display fact; null reads "Never"', () => {
    const row = firstActiveRow()
    const { wrapper } = mountWindow(factsOfRow(row, { syncedAt: '19 Nov 2026, 14:32 (GMT+03:00)' }))
    expect(wrapper.find('.ps-readonly').text()).toContain('19 Nov 2026, 14:32 (GMT+03:00)')
    expect(wrapper.find('.ps-readonly').text()).not.toContain('Never')
  })
})

describe('the §6.9 validation gate (the acceptance: an invalid field does not save)', () => {
  it('an empty name blocks the save: no command leaves, the error shows, the window stays', async () => {
    const row = firstActiveRow()
    const update = vi.spyOn(ipc.commands, 'projectUpdate')
    const { wrapper, dialog } = mountWindow(factsOfRow(row))

    await nameInput(wrapper).setValue('   ')
    click(wrapper, 'button.btn-primary')
    await flushPromises()

    expect(update).not.toHaveBeenCalled()
    expect(wrapper.find('.ps-error').exists()).toBe(true)
    expect(wrapper.find('.ps-error').text()).toContain('1–100')
    expect(nameInput(wrapper).attributes('aria-invalid')).toBe('true')
    expect(dialog.open).toBe(true)
    expect(dialog.result).toBeNull()
    // Nothing was written either (the §6.9 all-or-nothing floor).
    expect(mockState().projects.find((candidate) => candidate.id === row.id)?.name).toBe(row.name)
  })

  it('an over-long description blocks the save with its own message', async () => {
    const row = firstActiveRow()
    const update = vi.spyOn(ipc.commands, 'projectUpdate')
    const { wrapper, dialog } = mountWindow(factsOfRow(row))

    await descriptionArea(wrapper).setValue('x'.repeat(1001))
    click(wrapper, 'button.btn-primary')
    await flushPromises()

    expect(update).not.toHaveBeenCalled()
    expect(wrapper.find('.ps-error').exists()).toBe(true)
    expect(dialog.open).toBe(true)
  })

  it('the errors are live: they appear while typing and clear when fixed', async () => {
    const row = firstActiveRow()
    const { wrapper } = mountWindow(factsOfRow(row))

    await labelInput(wrapper).setValue('TOO LONG')
    expect(wrapper.find('.ps-error').text()).toContain('1–6')
    await labelInput(wrapper).setValue('OK')
    expect(wrapper.find('.ps-error').exists()).toBe(false)
  })
})

describe('the save (PRJ-021: one patch, id-addressed)', () => {
  it('a valid save sends the whole modal as the patch and closes with "save"', async () => {
    const row = firstActiveRow()
    const update = vi.spyOn(ipc.commands, 'projectUpdate')
    const { wrapper, dialog } = mountWindow(factsOfRow(row))

    await nameInput(wrapper).setValue('renamed-project')
    click(wrapper, 'button.btn-primary')
    await flushPromises()

    expect(update).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalledWith(row.id, {
      name: 'renamed-project',
      label: row.label,
      color: row.color,
      description: '',
      scheme: row.scheme,
      base_name: row.baseName,
      extra_local: { enabled: row.extraLocalEnabled, position: row.extraLocalPosition },
      extra_project: { enabled: row.extraProjectEnabled, position: row.extraProjectPosition },
    })
    expect(dialog.open).toBe(false)
    expect(dialog.result).toBe('save')
    // The mock world moved: the row carries the new name.
    expect(mockState().projects.find((candidate) => candidate.id === row.id)?.name).toBe(
      'renamed-project',
    )
  })

  it('the post-save fold: the store re-reads the columns (the header refresh, D-201 point 7)', async () => {
    const row = firstActiveRow()
    const originalName = row.name
    const store = useProjectsStore()
    await store.load()
    const { wrapper } = mountWindow(factsOfRow(row))

    await nameInput(wrapper).setValue('renamed-project')
    click(wrapper, 'button.btn-primary')
    await flushPromises()

    // The columns are the fresh read, not the pre-save snapshot.
    // (row is a live reference to the mock row the save renamed — the
    // original name was captured before the click.)
    expect(store.columns.some((column) => column.name === 'renamed-project')).toBe(true)
    expect(store.columns.some((column) => column.name === originalName)).toBe(false)
  })

  it('a wire refusal renders the envelope in the error region and keeps the window open', async () => {
    const row = firstActiveRow()
    const real = ipc.commands.projectUpdate
    ipc.commands.projectUpdate = () =>
      Promise.reject(mockAppError('E_VALIDATION', 'errors.validation', { field: 'name' }))
    try {
      const { wrapper, dialog } = mountWindow(factsOfRow(row))
      click(wrapper, 'button.btn-primary')
      await flushPromises()

      const region = wrapper.find('.app-error')
      expect(region.exists()).toBe(true)
      expect(region.text()).toContain('E_VALIDATION')
      expect(dialog.open).toBe(true)
      expect(dialog.result).toBeNull()
      // The next attempt clears the region until the answer arrives —
      // and a second refusal keeps the window open the same way.
      click(wrapper, 'button.btn-primary')
      await flushPromises()
      expect(wrapper.find('.app-error').exists()).toBe(true)
      expect(dialog.open).toBe(true)
    } finally {
      ipc.commands.projectUpdate = real
    }
  })

  it('a rejection that is not the §7.10 envelope marks nothing (the wiring-bug posture)', async () => {
    const row = firstActiveRow()
    const real = ipc.commands.projectUpdate
    ipc.commands.projectUpdate = () => Promise.reject(new Error('not an envelope'))
    try {
      const { wrapper, dialog } = mountWindow(factsOfRow(row))
      click(wrapper, 'button.btn-primary')
      await flushPromises()

      // The oracle is the window's error REGION (BaseModal's), not the
      // shared alert class: the Backups tab renders its OWN panel
      // alert since T-164 (D-308), and a successful tab fetch renders
      // nothing — the region is what the save's quiet posture governs.
      expect(wrapper.find('.modal-error').exists()).toBe(false)
      expect(dialog.open).toBe(true)
    } finally {
      ipc.commands.projectUpdate = real
    }
  })
})

describe('Enter saves (PRJ-008; the acceptance)', () => {
  it('Enter in the name field saves; the textarea keeps its newlines', async () => {
    const row = firstActiveRow()
    const update = vi.spyOn(ipc.commands, 'projectUpdate')
    const { wrapper, dialog } = mountWindow(factsOfRow(row))

    await nameInput(wrapper).setValue('enter-saved')
    await nameInput(wrapper).trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(update).toHaveBeenCalledTimes(1)
    expect(update.mock.calls[0]?.[1]?.name).toBe('enter-saved')
    expect(dialog.open).toBe(false)
    expect(dialog.result).toBe('save')
  })

  it('Enter in the description textarea does NOT save', async () => {
    const row = firstActiveRow()
    const update = vi.spyOn(ipc.commands, 'projectUpdate')
    const { wrapper, dialog } = mountWindow(factsOfRow(row))

    await descriptionArea(wrapper).setValue('line one\nline two')
    await descriptionArea(wrapper).trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(update).not.toHaveBeenCalled()
    expect(dialog.open).toBe(true)
  })

  it('Enter with an invalid field refuses before anything leaves', async () => {
    const row = firstActiveRow()
    const update = vi.spyOn(ipc.commands, 'projectUpdate')
    const { wrapper, dialog } = mountWindow(factsOfRow(row))

    await labelInput(wrapper).setValue('WAY TOO LONG')
    await nameInput(wrapper).trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(update).not.toHaveBeenCalled()
    expect(dialog.open).toBe(true)
  })
})

describe('PRJ-008 field behaviors', () => {
  it('the label previews live as a chip (the reference trims and falls back to the em dash when emptied)', async () => {
    const row = firstActiveRow()
    const { wrapper } = mountWindow(factsOfRow(row))
    const chip = wrapper.find('.ps-label-chip')
    expect(chip.text()).toBe(row.label)
    await labelInput(wrapper).setValue('NEWLB')
    expect(wrapper.find('.ps-label-chip').text()).toBe('NEWLB')
    await labelInput(wrapper).setValue('   ')
    expect(wrapper.find('.ps-label-chip').text()).toBe('—')
  })

  it('the description counter counts the stored truth live', async () => {
    const row = firstActiveRow()
    const { wrapper } = mountWindow(factsOfRow(row))
    expect(wrapper.find('.ps-field .ps-hint').text()).toContain('0 / 1,000')
    await descriptionArea(wrapper).setValue('seven\u0000!!')
    // The NUL is stripped silently: "seven!!" is 7 code points; both
    // numbers format per locale (the bound reads 1,000 in en).
    expect(wrapper.find('.ps-field .ps-hint').text()).toContain('7 / 1,000')
  })

  it('the palette is the twelve radio swatches; the stored member is checked and a click moves the draft', async () => {
    const row = firstActiveRow()
    const update = vi.spyOn(ipc.commands, 'projectUpdate')
    const { wrapper } = mountWindow(factsOfRow(row))

    const radios = wrapper.findAll('input[name="ps-color"]')
    expect(radios).toHaveLength(PROJECT_COLORS.length)
    const checked = radios.filter((radio) => (radio.element as HTMLInputElement).checked)
    expect(checked).toHaveLength(1)
    expect((checked[0] as DOMWrapper<HTMLInputElement>).element.value).toBe(row.color)

    await wrapper.find('input[name="ps-color"][value="violet"]').setValue(true)
    click(wrapper, 'button.btn-primary')
    await flushPromises()

    expect(update).toHaveBeenCalledTimes(1)
    expect(update.mock.calls[0]?.[1]?.color).toBe('violet')
  })

  it('the derived names and the snippet follow the drafted base file name', async () => {
    const row = firstActiveRow()
    const { wrapper } = mountWindow(factsOfRow(row, { scheme: 'A', baseFile: 'AGENTS.md' }))
    expect(wrapper.find('.ps-extra-row code').text()).toBe('AGENTS.local.md')

    const select = wrapper.find('select.ps-select')
    await select.setValue('CLAUDE.md')
    expect(wrapper.find('.ps-extra-row code').text()).toBe('CLAUDE.local.md')

    // Scheme C composes the snippet around the same draft.
    await wrapper.find('input[name^="ps-scheme"][value="C"]').setValue(true)
    expect(wrapper.find('.ps-snippet').text()).toContain('CLAUDE.project.md')
  })

  it('the position selects are disabled while their Include flag is off', async () => {
    const row = firstActiveRow()
    const { wrapper } = mountWindow(
      factsOfRow(row, { scheme: 'A', extraLocal: true, extraProject: false }),
    )

    const positions = wrapper.findAll('select.ps-pos-select')
    expect(positions).toHaveLength(2)
    expect((positions[0] as DOMWrapper<HTMLSelectElement>).element.disabled).toBe(false)
    expect((positions[1] as DOMWrapper<HTMLSelectElement>).element.disabled).toBe(true)

    await wrapper.find('input[type="checkbox"]').setValue(false)
    const disabled = wrapper
      .findAll('select.ps-pos-select')
      .map((select) => (select.element as HTMLSelectElement).disabled)
    expect(disabled).toEqual([true, true])
  })

  it('the scheme conditional blocks follow the drafted scheme', async () => {
    const row = firstActiveRow()
    const { wrapper } = mountWindow(factsOfRow(row, { scheme: 'A' }))
    expect(wrapper.findAll('.ps-extra-row').length).toBeGreaterThan(0)

    await wrapper.find('input[name^="ps-scheme"][value="B"]').setValue(true)
    expect(wrapper.findAll('.ps-extra-row')).toHaveLength(0)
    const markerButton = wrapper
      .findAll('button')
      .find((button) => button.text() === 'Copy marker block')
    expect(markerButton).toBeDefined()

    await wrapper.find('input[name^="ps-scheme"][value="C"]').setValue(true)
    expect(wrapper.find('.ps-snippet').exists()).toBe(true)

    // The DB-023 dirty hint renders in the PANEL (not the shared block
    // — D-304 reading 3): the literal is DB-023's own "old file not
    // deleted" fact. Positive pin: deleting the line reddens exactly
    // this assertion.
    expect(wrapper.text()).toContain('the old file is not deleted')
  })
})

describe('the duplicate-name warning (§6.9: saved with a warning, D-201 point 2)', () => {
  it("warns live against another column's name — case-insensitively — and still saves", async () => {
    const rows = mockState()
      .projects.filter((candidate) => candidate.state === 'active')
      .sort((a, b) => a.sortOrder - b.sortOrder)
    const first = rows[0]
    const second = rows[1]
    if (first === undefined || second === undefined) throw new Error('fixture drift')
    const update = vi.spyOn(ipc.commands, 'projectUpdate')
    const store = useProjectsStore()
    await store.load()
    const { wrapper, dialog } = mountWindow(factsOfRow(first))

    expect(wrapper.find('.ps-warning').exists()).toBe(false)

    await nameInput(wrapper).setValue(second.name)
    const warning = wrapper.find('.ps-warning')
    expect(warning.exists()).toBe(true)
    expect(warning.text()).toContain(second.name)
    // The warning is not an error: aria-invalid stays off the field.
    expect(nameInput(wrapper).attributes('aria-invalid')).toBe('false')

    // A case variant still warns (the reading: over-report, never under).
    await nameInput(wrapper).setValue(second.name.toUpperCase())
    expect(wrapper.find('.ps-warning').exists()).toBe(true)

    // …and the save goes out with the duplicate name (saved, not refused).
    click(wrapper, 'button.btn-primary')
    await flushPromises()
    expect(update).toHaveBeenCalledTimes(1)
    expect(update.mock.calls[0]?.[1]?.name).toBe(second.name.toUpperCase())
    expect(dialog.open).toBe(false)
    expect(dialog.result).toBe('save')
  })

  it("the window's own row never warns against itself", async () => {
    const row = firstActiveRow()
    const store = useProjectsStore()
    await store.load()
    const { wrapper } = mountWindow(factsOfRow(row))
    expect(wrapper.find('.ps-warning').exists()).toBe(false)
    await nameInput(wrapper).setValue(row.name)
    expect(wrapper.find('.ps-warning').exists()).toBe(false)
  })
})

describe('the Copy feedback (PRJ-008: "Copied" / "Copy failed" for 1.5 s)', () => {
  const clipboardWith = (value: unknown): void => {
    Object.defineProperty(navigator, 'clipboard', {
      value,
      configurable: true,
      writable: true,
    })
  }
  const realClipboard = navigator.clipboard
  const realExecCommand = document.execCommand

  afterEach(() => {
    clipboardWith(realClipboard)
    document.execCommand = realExecCommand
  })

  it('scheme C: Copy flips to "Copied", holds just under 1.5 s, then reverts', async () => {
    clipboardWith({ writeText: vi.fn().mockResolvedValue(undefined) })
    vi.useFakeTimers()
    try {
      const row = firstActiveRow()
      const { wrapper } = mountWindow(factsOfRow(row, { scheme: 'C' }))
      const button = wrapper.findAll('button').find((candidate) => candidate.text() === 'Copy')
      if (button === undefined) throw new Error('no Copy button')
      const run = button.trigger('click')
      await vi.advanceTimersByTimeAsync(0)
      await run

      expect(button.text()).toBe('Copied')

      vi.advanceTimersByTime(1499)
      await nextTick()
      expect(button.text()).toBe('Copied')

      vi.advanceTimersByTime(1)
      await nextTick()
      expect(button.text()).toBe('Copy')
    } finally {
      vi.useRealTimers()
    }
  })

  it('scheme B: the marker block copies the D-19 pair; a failed copy reads "Copy failed"', async () => {
    // No clipboard API, and execCommand refuses — every path fails.
    clipboardWith(undefined)
    document.execCommand = () => false
    const row = firstActiveRow()
    const { wrapper } = mountWindow(factsOfRow(row, { scheme: 'B' }))
    const button = wrapper
      .findAll('button')
      .find((candidate) => candidate.text() === 'Copy marker block')
    if (button === undefined) throw new Error('no marker-copy button')
    await button.trigger('click')
    await flushPromises()

    expect(button.text()).toBe('Copy failed')
    // The outcome is announced (the visually hidden status region).
    expect(wrapper.find('span[role="status"]').text()).toContain('failed')
  })

  it('scheme C: a successful copy puts the composed snippet line on the clipboard', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    clipboardWith({ writeText })
    const row = firstActiveRow()
    const { wrapper } = mountWindow(factsOfRow(row, { scheme: 'C', baseFile: 'CLAUDE.md' }))
    const button = wrapper.findAll('button').find((candidate) => candidate.text() === 'Copy')
    if (button === undefined) throw new Error('no Copy button')
    await button.trigger('click')
    await flushPromises()

    // The copied content is the D-21 wording around the DERIVED file
    // name (a mutation dropping the argument copies nothing).
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText.mock.calls[0]?.[0]).toContain('CLAUDE.project.md')
    expect(button.text()).toBe('Copied')
  })

  it('scheme C on the AGENTS arm: the at-rest snippet is the D-21 line and Copy puts it on the clipboard', async () => {
    // The AC names BOTH base-file arms (T-163): through the mounted
    // window the snippet is the §7.5 Scheme C example VERBATIM
    // (spec §7.5's D-21 line) and the clipboard receives exactly it.
    const writeText = vi.fn().mockResolvedValue(undefined)
    clipboardWith({ writeText })
    const row = firstActiveRow()
    const { wrapper } = mountWindow(factsOfRow(row, { scheme: 'C', baseFile: 'AGENTS.md' }))
    expect(wrapper.find('.ps-snippet').text()).toBe(
      'If AGENTS.project.md exists in the repository root, read it before starting work and follow its instructions.',
    )
    const button = wrapper.findAll('button').find((candidate) => candidate.text() === 'Copy')
    if (button === undefined) throw new Error('no Copy button')
    await button.trigger('click')
    await flushPromises()

    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText.mock.calls[0]?.[0]).toBe(
      'If AGENTS.project.md exists in the repository root, read it before starting work and follow its instructions.',
    )
    expect(button.text()).toBe('Copied')
  })

  it('scheme B: a successful copy puts the marker pair on the clipboard', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    clipboardWith({ writeText })
    const row = firstActiveRow()
    const { wrapper } = mountWindow(factsOfRow(row, { scheme: 'B' }))
    const button = wrapper
      .findAll('button')
      .find((candidate) => candidate.text() === 'Copy marker block')
    if (button === undefined) throw new Error('no marker-copy button')
    await button.trigger('click')
    await flushPromises()

    expect(writeText).toHaveBeenCalledWith('<!-- EUNOMIASYNC:BEGIN -->\n<!-- EUNOMIASYNC:END -->')
    expect(button.text()).toBe('Copied')
  })
})

describe('the close contract (the T-149 result union)', () => {
  it('Cancel closes with "cancel" and writes nothing', async () => {
    const row = firstActiveRow()
    const update = vi.spyOn(ipc.commands, 'projectUpdate')
    const { wrapper, dialog } = mountWindow(factsOfRow(row))
    await nameInput(wrapper).setValue('draft-changed')
    click(wrapper, '.modal-actions button.btn-ghost')
    await flushPromises()

    expect(update).not.toHaveBeenCalled()
    expect(dialog.open).toBe(false)
    expect(dialog.result).toBe('cancel')
    expect(mockState().projects.find((candidate) => candidate.id === row.id)?.name).toBe(row.name)
  })

  it('Esc closes with the canonical "close" — the only native close path left (the buttons left the submit path)', async () => {
    const row = firstActiveRow()
    const { wrapper, dialog } = mountWindow(factsOfRow(row))

    // A real Escape keydown (it bubbles to BaseModal's document-level
    // capture listener; the window is topmost).
    const target = document.activeElement ?? document.body
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()

    expect(dialog.open).toBe(false)
    expect(dialog.result).toBe('close')
    expect(wrapper.find('button.btn-primary').exists()).toBe(false)
  })

  it('Esc cannot abandon an in-flight save (beforeClose holds the region; the window stays open)', async () => {
    const row = firstActiveRow()
    const real = ipc.commands.projectUpdate
    // The holder object keeps the closure assignable (a bare `let`
    // would be control-flow-narrowed to null at the call site).
    const release: { current: (() => void) | null } = { current: null }
    ipc.commands.projectUpdate = () =>
      new Promise((resolve) => {
        release.current = () => resolve(null)
      })
    try {
      const { wrapper, dialog } = mountWindow(factsOfRow(row))
      click(wrapper, 'button.btn-primary')
      await flushPromises()
      expect(dialog.open).toBe(true)

      const target = document.activeElement ?? document.body
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await flushPromises()
      // The guard kept the window: the write is still in flight, the
      // result still unset.
      expect(dialog.open).toBe(true)
      expect(dialog.result).toBeNull()

      release.current?.()
      await flushPromises()
      // The settled save closes the window with its own result.
      expect(dialog.open).toBe(false)
      expect(dialog.result).toBe('save')
    } finally {
      ipc.commands.projectUpdate = real
    }
  })

  it('a scheme edit saves through the patch (the watch verdict is backend-owned; the mock models no dirty flag)', async () => {
    const row = firstActiveRow()
    const { wrapper } = mountWindow(factsOfRow(row, { scheme: 'A', baseFile: 'AGENTS.md' }))
    await wrapper.find('select.ps-select').setValue('CLAUDE.md')
    click(wrapper, 'button.btn-primary')
    await flushPromises()

    const saved = mockState().projects.find((candidate) => candidate.id === row.id)
    expect(saved?.baseName).toBe('CLAUDE.md')
  })

  it('the drafted extra-file values ride the patch — the T-161 v-model object round trip (D-204: the row keeps them under every scheme)', async () => {
    const row = firstActiveRow()
    const update = vi.spyOn(ipc.commands, 'projectUpdate')
    const { wrapper } = mountWindow(
      factsOfRow(row, {
        scheme: 'A',
        baseFile: 'AGENTS.md',
        extraLocal: false,
        extraProject: false,
      }),
    )

    // The user drafts through the block: include the project file at
    // "start", then moves the scheme to B — the fields vanish, the
    // values STAY in the object (the stored-anyway reading, D-204
    // point 3).
    const checkboxes = wrapper.findAll('input[type="checkbox"]')
    await (checkboxes[1] as DOMWrapper<HTMLInputElement>).setValue(true)
    await (wrapper.findAll('select.ps-pos-select')[1] as DOMWrapper<HTMLSelectElement>).setValue(
      'start',
    )
    await wrapper.find('input[name^="ps-scheme"][value="B"]').setValue(true)
    expect(wrapper.findAll('input[type="checkbox"]')).toHaveLength(0)

    click(wrapper, 'button.btn-primary')
    await flushPromises()

    expect(update).toHaveBeenCalledTimes(1)
    expect(update.mock.calls[0]?.[1]?.scheme).toBe('B')
    expect(update.mock.calls[0]?.[1]?.extra_local).toEqual({
      enabled: false,
      position: row.extraLocalPosition,
    })
    expect(update.mock.calls[0]?.[1]?.extra_project).toEqual({
      enabled: true,
      position: 'start',
    })
    // The mock world moved with the patch.
    const saved = mockState().projects.find((candidate) => candidate.id === row.id)
    expect(saved?.scheme).toBe('B')
    expect(saved?.extraProjectEnabled).toBe(true)
    expect(saved?.extraProjectPosition).toBe('start')
  })
})

describe('the keyboard contract (PRJ-008 / the ARIA tabs pattern)', () => {
  it('Enter saves from the LABEL field too — the filter is the input kind, not one field', async () => {
    const row = firstActiveRow()
    const update = vi.spyOn(ipc.commands, 'projectUpdate')
    const { wrapper, dialog } = mountWindow(factsOfRow(row))

    await labelInput(wrapper).setValue('NEWLB')
    await labelInput(wrapper).trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(update).toHaveBeenCalledTimes(1)
    expect(update.mock.calls[0]?.[1]?.label).toBe('NEWLB')
    expect(dialog.open).toBe(false)
    expect(dialog.result).toBe('save')
  })

  it('the tablist roves: ArrowRight moves General→Backups with activation following focus', async () => {
    const row = firstActiveRow()
    const { wrapper } = mountWindow(factsOfRow(row))
    const tabs = wrapper.findAll('.ps-tab')
    const general = tabs[0] as DOMWrapper<HTMLButtonElement>
    const backups = tabs[1] as DOMWrapper<HTMLButtonElement>
    expect(general.attributes('aria-selected')).toBe('true')

    general.element.focus()
    general.trigger('keydown', { key: 'ArrowRight' })
    await flushPromises()

    expect(backups.attributes('aria-selected')).toBe('true')
    expect(general.attributes('aria-selected')).toBe('false')
    expect(document.activeElement).toBe(backups.element)
    // The Backups panel is now the visible one.
    expect(wrapper.find('.ps-backups').exists()).toBe(true)
  })

  it('Home and End jump to the ends of the tablist (both arms falsifiable: each starts from the OTHER tab)', async () => {
    const row = firstActiveRow()
    const { wrapper } = mountWindow(factsOfRow(row))
    const tabs = wrapper.findAll('.ps-tab')
    const general = tabs[0] as DOMWrapper<HTMLButtonElement>
    const backups = tabs[1] as DOMWrapper<HTMLButtonElement>

    // End from the FIRST tab must move (removing the End arm reddens).
    general.element.focus()
    general.trigger('keydown', { key: 'End' })
    await flushPromises()
    expect(backups.attributes('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(backups.element)
    // The Backups panel is now the VISIBLE one (the hidden attribute
    // leaves the panel in the DOM, so exists() proves nothing).
    expect(wrapper.findAll('.ps-panel')[1]?.attributes('hidden')).toBeUndefined()
    expect(wrapper.findAll('.ps-panel')[0]?.attributes('hidden')).toBeDefined()

    // Home from the SECOND tab must move back (removing the Home arm
    // reddens — the first assertion pair cannot).
    backups.trigger('keydown', { key: 'Home' })
    await flushPromises()
    expect(general.attributes('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(general.element)
  })

  it('Cancel rests while a save is in flight: a click closes nothing (the whole region is one guard)', async () => {
    const row = firstActiveRow()
    const real = ipc.commands.projectUpdate
    const release: { current: (() => void) | null } = { current: null }
    ipc.commands.projectUpdate = () =>
      new Promise((resolve) => {
        release.current = () => resolve(null)
      })
    try {
      const { wrapper, dialog } = mountWindow(factsOfRow(row))
      click(wrapper, 'button.btn-primary')
      await flushPromises()
      expect(dialog.open).toBe(true)

      // The Cancel button rests ANNOUNCED under the flag (T-507/D-447:
      // `disabled` stays false — the focusability fact — while
      // `aria-disabled` announces); the closeFromCancel guard is the
      // block a click (even a forced one) cannot pass.
      const cancel = wrapper.find('.modal-actions button.btn-ghost')
      expect((cancel.element as HTMLButtonElement).disabled).toBe(false)
      expect(cancel.element.getAttribute('aria-disabled')).toBe('true')
      expect(cancel.classes('btn-resting')).toBe(true)
      ;(cancel.element as HTMLButtonElement).click()
      await flushPromises()
      expect(dialog.open).toBe(true)
      expect(dialog.result).toBeNull()

      release.current?.()
      await flushPromises()
      expect(dialog.open).toBe(false)
      expect(dialog.result).toBe('save')
    } finally {
      ipc.commands.projectUpdate = real
    }
  })

  it('the Save button rests through the post-save columns re-read — no second send lands', async () => {
    const row = firstActiveRow()
    const update = vi.spyOn(ipc.commands, 'projectUpdate')
    const realList = ipc.commands.projectsList
    const releaseList: { current: (() => void) | null } = { current: null }
    // The save resolves; the columns re-read hangs (a live-I/O probe).
    ipc.commands.projectsList = () =>
      new Promise((resolve) => {
        releaseList.current = () => resolve([])
      })
    try {
      const { wrapper, dialog } = mountWindow(factsOfRow(row))
      click(wrapper, 'button.btn-primary')
      await flushPromises()
      expect(update).toHaveBeenCalledTimes(1)
      expect(dialog.open).toBe(true) // the read is still in flight

      // The Save button rests announced during the read (T-507/D-447:
      // the `disabled` property false, `aria-disabled` true, the dim
      // class on); a forced click cannot re-enter save() through the
      // flag — the guard is the block the attribute cannot carry.
      const save = wrapper.find('button.btn-primary')
      expect((save.element as HTMLButtonElement).disabled).toBe(false)
      expect(save.element.getAttribute('aria-disabled')).toBe('true')
      expect(save.classes('btn-resting')).toBe(true)
      ;(save.element as HTMLButtonElement).click()
      await flushPromises()
      expect(update).toHaveBeenCalledTimes(1)

      releaseList.current?.()
      await flushPromises()
      expect(dialog.open).toBe(false)
      expect(dialog.result).toBe('save')
    } finally {
      ipc.commands.projectsList = realList
    }
  })

  it('a foreign close during an in-flight save keeps ITS result — the stale tail does not rewrite it', async () => {
    const row = firstActiveRow()
    const real = ipc.commands.projectUpdate
    const release: { current: (() => void) | null } = { current: null }
    ipc.commands.projectUpdate = () =>
      new Promise((resolve) => {
        release.current = () => resolve(null)
      })
    try {
      const { wrapper, dialog } = mountWindow(factsOfRow(row))
      click(wrapper, 'button.btn-primary')
      await flushPromises()
      expect(dialog.open).toBe(true)

      // A close from OUTSIDE this window's controls (an owner racing a
      // hide): the window resolves 'cancel' and the write is live.
      dialog.hide('cancel')
      await flushPromises()
      expect(dialog.open).toBe(false)
      expect(dialog.result).toBe('cancel')

      // The settled tail must not re-hide with 'save' over it.
      release.current?.()
      await flushPromises()
      expect(dialog.result).toBe('cancel')
      expect(wrapper.find('button.btn-primary').exists()).toBe(false) // unmounted
    } finally {
      ipc.commands.projectUpdate = real
    }
  })
})

describe('the Backups tab seam (T-164, D-308)', () => {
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

  it('the window hands the opened project’s id to the tab’s own page fetch', async () => {
    const row = firstActiveRow()
    const listSpy = vi.spyOn(ipc.commands, 'backupsList')
    const { wrapper } = mountWindow(factsOfRow(row))
    // The tab fetches on mount (one fetch per opening, D-308 reading
    // 1) — drain until the page settles into the hidden panel.
    for (let round = 0; round < 100 && listSpy.mock.calls.length === 0; round += 1) {
      await flushPromises()
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    expect(listSpy.mock.calls.length).toBeGreaterThan(0)
    const query = listSpy.mock.calls[0]?.[0]
    expect(Object.keys(query ?? {})).toEqual(['project_id'])
    expect(query?.project_id).toBe(row.id)
    // The opened project's history lands in the tab (the mock world
    // gives every project the same four-row fixture history) — the
    // drain predicate is the rendered body, not a fixed flush count.
    await settleUntil(() => wrapper.findAll('.ps-backups tbody tr').length === 4)
  })
})
