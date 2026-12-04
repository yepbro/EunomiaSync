// The archive confirmation's pins (T-165, PRJ-013…018, UI-010, NFR-021)
// on the wrapper's owner-facing contract: the copy states the spec's
// facts and the way back, the typed-name gate makes archiving
// impossible until the name matches, Enter with the exact match
// confirms (the acceptance), and the domain result arrives on the
// dialog object ('archive' | 'cancel' | 'close'). The oracles are the
// spec's literals and the useDialog state — not the catalog strings
// (those are the copy's carrier, asserted only as rendered behavior)
// and not the renderer's internals (ConfirmDialog's own suite pins
// those; here the wrapper is exercised through its public contract
// with the REAL renderer underneath).
//
// SINCE T-463 the ask also reads its own origin (the D-360 reading-5
// follow-up): the prefill battery drives the REAL mock backend — the
// rows are staged by direct mutation (the §5.7 posture), a spy only
// records the call or refuses one read over the facade seam (the
// ArchivedProjectsDialog spec's posture), and no mock implementation
// replaces the happy-path world.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, TeleportStub } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, type PropType } from 'vue'
import ArchiveProjectDialog from './ArchiveProjectDialog.vue'
import type { ArchiveProjectPayload, ArchiveProjectResult } from './ArchiveProjectDialog.vue'
import { useDialog, type Dialog } from '../ui/useDialog'
import { i18n } from '../../i18n'
import { ipc } from '../../ipc'
import { mockAppError } from '../../ipc/mock/errors'
import { mockState, resetMockState, type MockProjectRow } from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'

const mounted: VueWrapper[] = []

/**
 * The harness wraps the dialog one level deep: a ROOT-level teleport
 * bypasses VTU's stub replacement (the stub never sees it), and these
 * contract pins render the teleport in place (T-549/D-485 — the real
 * dialog anchors at document.body; the anchor pin lives in
 * ProjectColumnHeader.spec, unstubbed).
 */
const ArchiveHost = defineComponent({
  components: { ArchiveProjectDialog },
  props: {
    dialog: {
      type: Object as PropType<Dialog<ArchiveProjectPayload, ArchiveProjectResult>>,
      required: true,
    },
  },
  setup(props) {
    return () => h(ArchiveProjectDialog, { dialog: props.dialog })
  },
})

const mountArchive = (
  payload: ArchiveProjectPayload,
): { wrapper: VueWrapper; dialog: Dialog<ArchiveProjectPayload, ArchiveProjectResult> } => {
  const dialog = useDialog<ArchiveProjectPayload, ArchiveProjectResult>()
  dialog.show(payload)
  const wrapper = mount(ArchiveHost, {
    props: { dialog },
    // T-549/D-485: the dialog anchors at document.body now; these
    // contract pins render the teleport in place (the anchor pin
    // lives in ProjectColumnHeader.spec, unstubbed).
    // T-549/D-485 (review r1 P2-2): TeleportStub, not the default —
    // see MatrixTreeRows.spec's stub note.
    global: { plugins: [i18n], stubs: { Teleport: TeleportStub } },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return { wrapper, dialog }
}

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

// The test's own payload: the seed's first project (data, not copy —
// a scan variant and a differently-named variant derive from it).
const MANUAL: ArchiveProjectPayload = { projectName: 'EunomiaSync', origin: 'manual' }

const confirmOf = (wrapper: VueWrapper): HTMLButtonElement =>
  wrapper.find('button[value="confirm"]').element as HTMLButtonElement

/** A real Escape keydown (it bubbles to BaseModal's document-level
 * capture listener). */
const pressEscape = (): void => {
  const target = document.activeElement ?? document.body
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
}

describe('ArchiveProjectDialog copy (PRJ-013…018: the dialog explains what happens)', () => {
  it('the title and the explanation line render, and the line states the three spec facts', () => {
    const { wrapper } = mountArchive(MANUAL)
    expect(wrapper.find('h2').text()).toBe('Archive project')
    const line = wrapper.find('.modal-text').text()
    // The spec's literals (PRJ-013…018): the folder is not touched,
    // assignments are kept, the project does not take part in syncs.
    expect(line).toContain('folder is not touched')
    expect(line).toContain('assignments are kept')
    expect(line).toContain('taking part in syncs')
    // The named project opens the line.
    expect(line).toContain('"EunomiaSync"')
  })

  it('the text names the way back through "Archived projects"', () => {
    const { wrapper } = mountArchive(MANUAL)
    // PRJ-013…018: "the text names the way back through 'Archived
    // projects'" — the screen's name is in the rendered line.
    expect(wrapper.find('.modal-text').text()).toContain('"Archived projects"')
  })

  it('a manual project carries no exclusions clause (PRJ-017 is the scan arm)', () => {
    const { wrapper } = mountArchive(MANUAL)
    expect(wrapper.find('.modal-text').text()).not.toContain('exclusions')
  })

  it('a scan-found project gains the exclusions clause (PRJ-017)', () => {
    const { wrapper } = mountArchive({ ...MANUAL, origin: 'scan' })
    const line = wrapper.find('.modal-text').text()
    expect(line).toContain('its path goes to the exclusions list')
    // The scan arm carries the same way back and the same named
    // project — the clause is ADDITIVE (round 1, P3-2).
    expect(line).toContain('"Archived projects"')
    expect(line).toContain('"EunomiaSync"')
  })

  it("the name field renders under its label, and the confirm button is the mock-up's danger arm", () => {
    const { wrapper } = mountArchive(MANUAL)
    const input = wrapper.find('input')
    expect(input.exists()).toBe(true)
    expect(wrapper.find('label').text()).toBe('Type the project name to confirm')
    expect(wrapper.find('label').attributes('for')).toBe(input.attributes('id'))
    expect(confirmOf(wrapper).classList.contains('btn-danger')).toBe(true)
    expect(confirmOf(wrapper).textContent?.trim()).toBe('Archive')
    expect(wrapper.find('button[value="cancel"]').classes()).toContain('btn-ghost')
    // The cancel label rides the composition too (the payload's
    // cancelLabel renders — a dropped key would ship an empty button).
    expect(wrapper.find('button[value="cancel"]').text()).toBe('Cancel')
  })

  it("opening hands focus to the name field (the demo's own hand-over)", () => {
    const { wrapper } = mountArchive(MANUAL)
    expect(document.activeElement).toBe(wrapper.find('input').element)
  })
})

describe('ArchiveProjectDialog gate (UI-010: without the name, archiving is impossible)', () => {
  it('the confirm button starts disabled with nothing typed', () => {
    const { wrapper } = mountArchive(MANUAL)
    expect(confirmOf(wrapper).disabled).toBe(true)
  })

  it('a wrong name keeps the confirm disabled', async () => {
    const { wrapper } = mountArchive(MANUAL)
    await wrapper.find('input').setValue('eunomiasync')
    expect(confirmOf(wrapper).disabled).toBe(true)
  })

  it('typing the exact name enables the confirm', async () => {
    const { wrapper } = mountArchive(MANUAL)
    await wrapper.find('input').setValue('EunomiaSync')
    expect(confirmOf(wrapper).disabled).toBe(false)
  })

  it("the gate targets the payload's name, not a fixed string", async () => {
    const { wrapper } = mountArchive({ projectName: 'yepbro/site', origin: 'manual' })
    // Another real project's name is still a non-match here.
    await wrapper.find('input').setValue('EunomiaSync')
    expect(confirmOf(wrapper).disabled).toBe(true)
    await wrapper.find('input').setValue('yepbro/site')
    expect(confirmOf(wrapper).disabled).toBe(false)
  })
})

describe('ArchiveProjectDialog results (the T-149 close contract through the renderer)', () => {
  it('Enter in the field with the exact match confirms: the dialog closes with "archive"', async () => {
    const { wrapper, dialog } = mountArchive(MANUAL)
    await wrapper.find('input').setValue('EunomiaSync')
    // The full path in one step: the field's Enter → the gated confirm
    // → the dialog's own submission → the wrapper's result translation
    // → the owner's domain result.
    await wrapper.find('input').trigger('keydown.enter')
    expect(dialog.open).toBe(false)
    expect(dialog.result).toBe('archive')
  })

  it('Enter with a non-match confirms nothing: the dialog stays open with no result', async () => {
    const { wrapper, dialog } = mountArchive(MANUAL)
    await wrapper.find('input').setValue('eunomiasync')
    await wrapper.find('input').trigger('keydown.enter')
    expect(dialog.open).toBe(true)
    expect(dialog.result).toBeNull()
  })

  it('a real confirm click after a matched name closes with "archive"', async () => {
    const { wrapper, dialog } = mountArchive(MANUAL)
    await wrapper.find('input').setValue('EunomiaSync')
    confirmOf(wrapper).click()
    await nextTick()
    expect(dialog.open).toBe(false)
    expect(dialog.result).toBe('archive')
  })

  it('a cancel click closes with "cancel"', async () => {
    const { wrapper, dialog } = mountArchive(MANUAL)
    ;(wrapper.find('button[value="cancel"]').element as HTMLButtonElement).click()
    await nextTick()
    expect(dialog.open).toBe(false)
    expect(dialog.result).toBe('cancel')
  })

  it('Esc closes with the canonical "close"', async () => {
    const { dialog } = mountArchive(MANUAL)
    pressEscape()
    await nextTick()
    expect(dialog.open).toBe(false)
    expect(dialog.result).toBe('close')
  })
})

// The T-463 prefill battery: the served ask reads its own origin
// through `project_get` (the D-360 reading-5 honest gap, closed). The
// world is the mock backend's (the §5.7 posture — the fixture rows
// hydrate scan-born, so EVERY arm stamps `addedVia` explicitly and
// the pins state exactly the fact they claim).
const PREFILL_PROFILE: FixtureProfile = {
  seed: 3,
  projects: 1,
  instructions: 0,
  headings: 0,
  assignments: 0,
  archivedProjects: 0,
  variantsPerInstruction: 1,
  exclusions: 0,
}

/** The one active row of the tiny world — the ask's subject. */
function prefillRow(): MockProjectRow {
  const row = mockState().projects.find((candidate) => candidate.state === 'active')
  if (row === undefined) throw new Error('fixture drift: no active project row')
  return row
}

describe('ArchiveProjectDialog origin prefill (T-463: the ask reads its own origin — the D-360 reading-5 follow-up)', () => {
  beforeEach(() => {
    resetMockState(PREFILL_PROFILE)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('the ask reads the payload id through project_get and a scan-born answer states the PRJ-017 clause', async () => {
    const row = prefillRow()
    row.addedVia = 'scan'
    const read = vi.spyOn(ipc.commands, 'projectGet')
    const { wrapper } = mountArchive({ projectName: row.name, projectId: row.id })
    // Before the wire speaks the line renders without the clause —
    // absence is the honest in-flight state (no fabricated arm).
    expect(wrapper.find('.modal-text').text()).not.toContain('exclusions')
    await flushPromises()
    // The reading pin: exactly the payload's id, once — the ask reads
    // its own project, not a neighbor's row.
    expect(read).toHaveBeenCalledTimes(1)
    expect(read.mock.calls[0]?.[0]).toBe(row.id)
    // PRJ-017's literal (the spec's wording, the §6.4 archive row).
    expect(wrapper.find('.modal-text').text()).toContain('its path goes to the exclusions list')
    // The clause is additive (round 1, P3-2): the way back and the
    // named project ride the same line.
    expect(wrapper.find('.modal-text').text()).toContain('"Archived projects"')
    expect(wrapper.find('.modal-text').text()).toContain(`"${row.name}"`)
  })

  it('a manual-born answer states no clause (PRJ-017 is the scan arm)', async () => {
    const row = prefillRow()
    row.addedVia = 'manual'
    const { wrapper } = mountArchive({ projectName: row.name, projectId: row.id })
    await flushPromises()
    expect(wrapper.find('.modal-text').text()).not.toContain('exclusions')
  })

  it('a refused read keeps the ask alive without the clause — the gate and the results still work', async () => {
    const row = prefillRow()
    row.addedVia = 'scan'
    vi.spyOn(ipc.commands, 'projectGet').mockRejectedValueOnce(
      mockAppError('E_DB_CORRUPT', 'errors.db_corrupt', {}),
    )
    const { wrapper, dialog } = mountArchive({ projectName: row.name, projectId: row.id })
    await flushPromises()
    // No clause, and no fabricated lie of a success — the ask owns no
    // error region; the read's failure is the absent clause alone.
    expect(wrapper.find('.modal-text').text()).not.toContain('exclusions')
    // The ask is fully alive: the typed-name gate and the close
    // contract work untouched by the failed read.
    await wrapper.find('input').setValue(row.name)
    await wrapper.find('input').trigger('keydown.enter')
    expect(dialog.open).toBe(false)
    expect(dialog.result).toBe('archive')
  })

  it('a drifted added_via literal states no clause — a wire lie never renders', async () => {
    const row = prefillRow()
    row.addedVia = 'scan'
    const real = ipc.commands.projectGet
    vi.spyOn(ipc.commands, 'projectGet').mockImplementationOnce(async (projectId: string) => ({
      ...(await real(projectId)),
      added_via: 'quarantined',
    }))
    const { wrapper } = mountArchive({ projectName: row.name, projectId: row.id })
    await flushPromises()
    expect(wrapper.find('.modal-text').text()).not.toContain('exclusions')
  })

  it('a spoken drifted answer withdraws the seed clause — the wire word is final over the payload origin', async () => {
    const row = prefillRow()
    const real = ipc.commands.projectGet
    vi.spyOn(ipc.commands, 'projectGet').mockImplementationOnce(async (projectId: string) => ({
      ...(await real(projectId)),
      added_via: 'quarantined',
    }))
    // The seed claims scan (the clause shows while the read is in
    // flight); the spoken drifted answer withdraws it — the settle's
    // "not a member" word cannot be resurrected by the seed origin.
    const { wrapper } = mountArchive({ projectName: row.name, origin: 'scan', projectId: row.id })
    expect(wrapper.find('.modal-text').text()).toContain('its path goes to the exclusions list')
    await flushPromises()
    expect(wrapper.find('.modal-text').text()).not.toContain('exclusions')
  })

  it('typing across the settle keeps the field and the confirm — the settle edits the copy in place (round-1 P1-1)', async () => {
    const row = prefillRow()
    row.addedVia = 'scan'
    // The read is held mid-flight while the user types into the
    // destructive-action gate.
    let release!: () => void
    const hold = new Promise<void>((resolve) => {
      release = resolve
    })
    const real = ipc.commands.projectGet
    vi.spyOn(ipc.commands, 'projectGet').mockImplementationOnce((projectId: string) =>
      hold.then(() => real(projectId)),
    )
    const { wrapper, dialog } = mountArchive({ projectName: row.name, projectId: row.id })
    await wrapper.find('input').setValue(row.name)
    const confirmOf = (): HTMLButtonElement =>
      wrapper.find('button[value="confirm"]').element as HTMLButtonElement
    expect(confirmOf().disabled).toBe(false)
    // The read lands its scan answer mid-ask: the clause joins the
    // line, and the gate's state is untouched — the typed name
    // survives, the confirm stays enabled, the ask still confirms.
    release()
    await flushPromises()
    expect(wrapper.find('.modal-text').text()).toContain('its path goes to the exclusions list')
    expect((wrapper.find('input').element as HTMLInputElement).value).toBe(row.name)
    expect(confirmOf().disabled).toBe(false)
    await wrapper.find('input').trigger('keydown.enter')
    expect(dialog.open).toBe(false)
    expect(dialog.result).toBe('archive')
  })

  it('no payload id, no read: the seed world stays off the wire and the payload origin rules', async () => {
    const read = vi.spyOn(ipc.commands, 'projectGet')
    const scanSeed = mountArchive({ projectName: 'EunomiaSync', origin: 'scan' })
    const manualSeed = mountArchive({ projectName: 'EunomiaSync', origin: 'manual' })
    await flushPromises()
    expect(read).not.toHaveBeenCalled()
    expect(scanSeed.wrapper.find('.modal-text').text()).toContain(
      'its path goes to the exclusions list',
    )
    expect(manualSeed.wrapper.find('.modal-text').text()).not.toContain('exclusions')
  })

  it('the settled wire answer wins over the payload seed origin', async () => {
    const row = prefillRow()
    row.addedVia = 'scan'
    const { wrapper } = mountArchive({
      projectName: row.name,
      origin: 'manual',
      projectId: row.id,
    })
    await flushPromises()
    // The stored row is the truth; the opener's claim is data the
    // settled answer corrects.
    expect(wrapper.find('.modal-text').text()).toContain('its path goes to the exclusions list')
  })
})
