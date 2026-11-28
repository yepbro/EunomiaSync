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
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import ArchiveProjectDialog from './ArchiveProjectDialog.vue'
import type { ArchiveProjectPayload, ArchiveProjectResult } from './ArchiveProjectDialog.vue'
import { useDialog, type Dialog } from '../ui/useDialog'
import { i18n } from '../../i18n'

const mounted: VueWrapper[] = []

const mountArchive = (
  payload: ArchiveProjectPayload,
): { wrapper: VueWrapper; dialog: Dialog<ArchiveProjectPayload, ArchiveProjectResult> } => {
  const dialog = useDialog<ArchiveProjectPayload, ArchiveProjectResult>()
  dialog.show(payload)
  const wrapper = mount(ArchiveProjectDialog, {
    props: { dialog },
    global: { plugins: [i18n] },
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
