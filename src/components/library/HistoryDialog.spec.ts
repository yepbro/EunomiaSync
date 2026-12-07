// The History panel's component battery (T-195, LIB-026/027, D-303):
// the card's "done" line — a component test of the list and the
// restore. The dialog is mounted over the REAL mock backend through
// the T-149 contract (a real useDialog state shown with the payload),
// the revisions are STAGED through the mock's own commands (the
// fixture generator writes no revisions), and every assertion reads
// the DOM the user sees plus the store's tree (the restore's landing —
// the gated reload the panel consumes).
//
// The oracles are independent: the names in the entity cells come from
// the staging calls' arguments (the snapshot fact), the When column is
// pinned to UI-020's own zone-bearing literal (never a mirror of
// formatDateTime), the restore's effect is the store tree and the wire
// spy, and the P1 boundary is the vocabulary of every rendered button
// (D-303 reading 11 — the LIB-028 surfaces absent, not stubbed).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import HistoryDialog, { type HistoryPayload, type HistoryResult } from './HistoryDialog.vue'
import { useDialog, type Dialog } from '../ui/useDialog'
import { useLibraryStore } from '../../stores/library/store'
import type { LibraryInstructionRow } from '../../stores/library/types'
import { ipc } from '../../ipc'
import { resetMockState } from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'
import { i18n } from '../../i18n'

/** Three variants per instruction: the two cycles test deletes two. */
const PROFILE: FixtureProfile = {
  seed: 23,
  projects: 1,
  instructions: 1,
  headings: 0,
  assignments: 0,
  archivedProjects: 0,
  variantsPerInstruction: 3,
  exclusions: 0,
}

type PanelDialog = Dialog<HistoryPayload, HistoryResult>

const mounted: VueWrapper[] = []
const dialogs: PanelDialog[] = []

beforeEach(() => {
  setActivePinia(createPinia())
  resetMockState(PROFILE)
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  dialogs.splice(0)
})

/**
 * Settles the macrotask queue, bounded by the named predicate: the
 * panel's reads ride the mock's write path (each staged change's
 * snapshot hash runs REAL webcrypto — a libuv round-trip a microtask
 * flush does not wait for), and the restore's gated reload is a full
 * `library_get` behind it. Exceeding the bound fails the setup loudly
 * instead of passing on a race.
 */
async function settleUntil(predicate: () => boolean): Promise<void> {
  for (let round = 0; round < 100; round += 1) {
    await flushPromises()
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error('the panel did not settle within the drain bound')
}

/**
 * Stages one variant's full lifecycle through the mock's own commands:
 * created (a create revision), given its body (an update revision),
 * deleted (a delete revision). The arguments ARE the facts the panel
 * must surface — the independent oracle for the entity names and the
 * snapshot view.
 */
async function stageDeletedVariant(
  instruction: { readonly id: string },
  name: string,
  text: string,
): Promise<string> {
  const created = await ipc.commands.variantCreate(instruction.id, name, 'empty')
  await ipc.commands.variantUpdate(created.id, null, text)
  await ipc.commands.variantDelete(created.id, null)
  return created.id
}

/** Loads the store, opens the panel on the world's instruction and
 * mounts the dialog — the shape the editor (the owner) binds. */
async function openPanel(): Promise<{
  wrapper: VueWrapper
  store: ReturnType<typeof useLibraryStore>
  instruction: LibraryInstructionRow
  dialog: PanelDialog
}> {
  const store = useLibraryStore()
  await store.load()
  const instruction = store.rows.find(
    (row): row is LibraryInstructionRow => row.kind === 'instruction',
  )
  if (instruction === undefined) throw new Error('fixture drift: the world holds no instruction')
  const dialog = useDialog<HistoryPayload, HistoryResult>()
  dialog.show({ instructionId: instruction.id, instructionName: instruction.title })
  const wrapper = mount(HistoryDialog, {
    // Attached: the BaseModal focus pins need a connected document.
    attachTo: document.body,
    global: { plugins: [i18n] },
    props: { dialog },
  })
  await flushPromises()
  mounted.push(wrapper)
  dialogs.push(dialog)
  return { wrapper, store, instruction, dialog }
}

/** The panel's table rows, in display order (newest first). */
const histRows = (wrapper: VueWrapper) => wrapper.findAll('.hist-table tbody tr')

/** The panel's own dialog element (the restore confirm chains a
 * second one on top; this one titles itself "History — …"). */
const panelDialog = (wrapper: VueWrapper) =>
  wrapper
    .findAll('dialog')
    .find((dialog) => (dialog.element.querySelector('h2')?.textContent ?? '').startsWith('History'))
    ?.element as HTMLDialogElement | undefined

/** The restore confirmation (the panel's internal chain). */
const restoreConfirm = (wrapper: VueWrapper) =>
  wrapper
    .findAll('dialog')
    .find((dialog) => dialog.element.querySelector('h2')?.textContent === 'Restore variant')

const confirmButton = (wrapper: VueWrapper, value: string) =>
  restoreConfirm(wrapper)
    ?.findAll('button')
    .find((button) => button.attributes('value') === value)

/** The table row whose entity cell names the given entity. */
const rowByEntity = (wrapper: VueWrapper, entity: string) =>
  histRows(wrapper).find((row) => row.find('.hist-entity').text().includes(entity))

/** The delete row of the named entity — the row carrying the Restore
 * variant button (the newest row of a deleted entity's set). */
const deleteRowByEntity = (wrapper: VueWrapper, entity: string) =>
  histRows(wrapper).find(
    (row) =>
      row.find('.hist-entity').text().includes(entity) && row.find('.hist-op').text() === 'delete',
  )

/** The spy idioms: the wire call recorded, the captured original runs —
 * the REAL answers feed every fold and fill (the T-194 pattern). */
function spyRevisionGet(calls: string[]): void {
  const real = ipc.commands.revisionGet
  vi.spyOn(ipc.commands, 'revisionGet').mockImplementation(async (id) => {
    calls.push(id)
    return real(id)
  })
}

function spyVariantRestore(calls: string[]): void {
  const real = ipc.commands.variantRestore
  vi.spyOn(ipc.commands, 'variantRestore').mockImplementation(async (id) => {
    calls.push(id)
    return real(id)
  })
}

describe('HistoryDialog — the list (T-195, LIB-026, D-303 reading 2)', () => {
  it('renders the staged revisions — number, zone-bearing time, operation, entity — newest first', async () => {
    await stageDeletedVariant({ id: (await worldInstruction()).id }, 'Scratch', 'The scratch body.')
    const { wrapper, instruction } = await openPanel()
    await settleUntil(() => histRows(wrapper).length === 3)

    const rows = histRows(wrapper)
    // Newest first: the delete (rev 3) on top, then the update, then
    // the create (rev 1) — the rev_no column mirrors the staged facts.
    // The cells read through their parity name spans (D-492/T-571 —
    // the cells' textContent carries the pairs twice).
    expect(rows[0]!.get('.hist-no .visually-hidden').text()).toBe('#3')
    expect(rows[1]!.get('.hist-no .visually-hidden').text()).toBe('#2')
    expect(rows[2]!.get('.hist-no .visually-hidden').text()).toBe('#1')
    // UI-020's own literal: the time carries the zone ("always shown
    // with the time zone") — a raw ISO stamp has no GMT offset.
    expect(rows[0]!.get('.hist-when .visually-hidden').text()).toMatch(/GMT[+-]\d{2}:\d{2}$/)
    // The ops render through the closed vocabulary's labels.
    expect(rows[0]!.find('.hist-op').text()).toBe('delete')
    expect(rows[1]!.find('.hist-op').text()).toBe('update')
    expect(rows[2]!.find('.hist-op').text()).toBe('create')
    // The entity cell names the variant — the name it died with (the
    // delete snapshot's fact, filled from the wire).
    for (const row of rows) {
      expect(row.find('.hist-entity').text()).toContain('Scratch')
    }
    // The empty state stays hidden; the title names the instruction.
    expect(wrapper.get('.hist-empty').attributes('hidden')).toBeDefined()
    // The table is VISIBLE with rows present (the paired toggle the
    // empty-state test pins from the other side).
    expect(wrapper.get('.hist-table').attributes('hidden')).toBeUndefined()
    expect(panelDialog(wrapper)!.querySelector('h2')?.textContent).toContain(instruction.title)
  })

  it('the instruction row renders the word "Instruction" (the demo cell fact)', async () => {
    const instruction = await worldInstruction()
    await ipc.commands.instructionUpdate(instruction.id, 'Renamed instruction')
    const { wrapper } = await openPanel()
    await settleUntil(() => histRows(wrapper).length === 1)

    const row = histRows(wrapper)[0]!
    expect(row.find('.hist-op').text()).toBe('update')
    expect(row.get('.hist-entity .visually-hidden').text()).toBe('Instruction')
    // The title carries the CURRENT name (the payload's fact).
    expect(panelDialog(wrapper)!.querySelector('h2')?.textContent).toContain('Renamed instruction')
  })

  it('an instruction with no revisions shows the empty state, the table hidden', async () => {
    const { wrapper } = await openPanel()
    await settleUntil(() => panelDialog(wrapper) !== undefined)
    await flushPromises()

    expect(histRows(wrapper).length).toBe(0)
    expect(wrapper.get('.hist-empty').attributes('hidden')).toBeUndefined()
    expect(wrapper.get('.hist-table').attributes('hidden')).toBeDefined()
    // The empty sentence's parity pair (D-492/T-571).
    // The twin must stay VISIBLY rendered too — hiding it (the hidden
    // attribute, an inline display:none, a hidden ancestor) leaves the
    // pair's visible half blank while the text read still passes (D-511
    // review r1 P3-2). Every parity-pair twin assertion in this file carries
    // the isVisible check beside it. The hide-by-class arm rides
    // beside it too (T-586): each twin's class list carries neither
    // visually-hidden nor hidden — visually-hidden hides through CSS
    // the unit environment never loads (the D-522 boundary), and
    // hidden is pinned as the sibling DOM hide name.
    expect(wrapper.get('.hist-empty .visually-hidden').text()).toBe('No versions yet.')
    expect(wrapper.get('.hist-empty span[aria-hidden="true"]').isVisible()).toBe(true)
    expect(wrapper.get('.hist-empty span[aria-hidden="true"]').classes()).not.toContain(
      'visually-hidden',
    )
    expect(wrapper.get('.hist-empty span[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(wrapper.get('.hist-empty span[aria-hidden="true"]').text()).toBe('No versions yet.')
  })
})

describe('HistoryDialog — the deleted-variant name fill (D-303 reading 3)', () => {
  it("the deleted variant's rows show the snapshot name, one revision_get per entity", async () => {
    const instruction = await worldInstruction()
    await stageDeletedVariant(instruction, 'Doomed', 'The doomed body.')
    const calls: string[] = []
    spyRevisionGet(calls)

    const { wrapper } = await openPanel()
    await settleUntil(() => rowByEntity(wrapper, 'Doomed') !== undefined)

    // All three of the variant's rows (create, update, delete) name it;
    // the fill fetched ONE snapshot — the entity's newest delete row.
    expect(histRows(wrapper).length).toBe(3)
    for (const row of histRows(wrapper)) {
      expect(row.find('.hist-entity').text()).toContain('Doomed')
    }
    expect(calls.length).toBe(1)
  })

  it("an active variant's rows resolve from the tree — no fill fetch", async () => {
    const instruction = await worldInstruction()
    const created = await ipc.commands.variantCreate(instruction.id, 'Survivor', 'empty')
    await ipc.commands.variantDelete(created.id, null)
    await ipc.commands.variantRestore(created.id)
    const calls: string[] = []
    spyRevisionGet(calls)

    const { wrapper } = await openPanel()
    await settleUntil(() => histRows(wrapper).length === 3)

    for (const row of histRows(wrapper)) {
      expect(row.find('.hist-entity').text()).toContain('Survivor')
    }
    expect(calls.length).toBe(0)
  })

  it('a refused name fill keeps the honest fallback label and surfaces the envelope', async () => {
    const instruction = await worldInstruction()
    await stageDeletedVariant(instruction, 'Unnamed', 'The unnamed body.')
    // The fill's fetch refuses; the captured original never runs.
    vi.spyOn(ipc.commands, 'revisionGet').mockRejectedValue({
      code: 'E_VALIDATION',
      message_key: 'errors.validation',
      params: { field: 'id', reason: 'no revision has this id' },
    })

    const { wrapper } = await openPanel()
    await settleUntil(() => wrapper.find('.modal-error').exists())

    // The rows keep the honest fallback (the variant IS deleted)…
    for (const row of histRows(wrapper)) {
      expect(row.find('.hist-entity').text()).toContain('Deleted variant')
    }
    // …and the region carries the envelope (UI-011).
    expect(wrapper.find('.modal-error').exists()).toBe(true)
  })
})

describe('HistoryDialog — the version view (D-303 reading 4)', () => {
  it("a variant row's disclosure fetches revision_get and shows the §9.8 name + text", async () => {
    const instruction = await worldInstruction()
    await stageDeletedVariant(instruction, 'Versioned', 'The versioned body.')
    const calls: string[] = []
    spyRevisionGet(calls)

    const { wrapper } = await openPanel()
    await settleUntil(() => rowByEntity(wrapper, 'Versioned') !== undefined)
    const summary = rowByEntity(wrapper, 'Versioned')!.find('summary')
    await summary.trigger('click')
    // The drain is the RENDERED fact, never the wire spy (the round-2
    // P2-2: the spy records the call's start, not the answer's
    // landing).
    await settleUntil(() =>
      rowByEntity(wrapper, 'Versioned')!
        .find('.hist-snap-body')
        .text()
        .includes('The versioned body.'),
    )

    const body = rowByEntity(wrapper, 'Versioned')!.find('.hist-snap-body')
    expect(body.text()).toContain('Versioned')
    // The pre reads through its parity name span (the textContent
    // carries the pair twice — D-492/T-571).
    expect(body.get('.hist-snap-text .visually-hidden').text()).toBe('The versioned body.')
  })

  it("an instruction row's disclosure shows the §9.8 name + state", async () => {
    const instruction = await worldInstruction()
    await ipc.commands.instructionUpdate(instruction.id, 'Renamed instruction')
    const calls: string[] = []
    spyRevisionGet(calls)

    const { wrapper } = await openPanel()
    await settleUntil(() => histRows(wrapper).length === 1)
    await histRows(wrapper)[0]!.find('summary').trigger('click')
    await settleUntil(() =>
      histRows(wrapper)[0]!.find('.hist-snap-body').text().includes('Renamed instruction'),
    )

    const body = histRows(wrapper)[0]!.find('.hist-snap-body')
    expect(body.text()).toContain('Renamed instruction')
    expect(body.text()).toContain('active')
    // The instruction snapshot's key/value pairs too (D-492/T-571 —
    // review r1 P2-2): both arms of the Name row and the State row.
    const rows = body.findAll('.hist-snap-row')
    expect(rows).toHaveLength(2)
    expect(rows[0]!.get('.hist-snap-key .visually-hidden').text()).toBe('Name')
    expect(rows[0]!.get('.hist-snap-key span[aria-hidden="true"]').isVisible()).toBe(true)
    expect(rows[0]!.get('.hist-snap-key span[aria-hidden="true"]').classes()).not.toContain(
      'visually-hidden',
    )
    expect(rows[0]!.get('.hist-snap-key span[aria-hidden="true"]').classes()).not.toContain(
      'hidden',
    )
    expect(rows[0]!.get('.hist-snap-key span[aria-hidden="true"]').text()).toBe('Name')
    expect(rows[0]!.findAll('.visually-hidden')[1]!.text()).toBe('Renamed instruction')
    expect(rows[0]!.findAll('span[aria-hidden="true"]')[1]!.isVisible()).toBe(true)
    expect(rows[0]!.findAll('span[aria-hidden="true"]')[1]!.classes()).not.toContain(
      'visually-hidden',
    )
    expect(rows[0]!.findAll('span[aria-hidden="true"]')[1]!.classes()).not.toContain('hidden')
    expect(rows[0]!.findAll('span[aria-hidden="true"]')[1]!.text()).toBe('Renamed instruction')
    expect(rows[1]!.get('.hist-snap-key .visually-hidden').text()).toBe('State')
    expect(rows[1]!.get('.hist-snap-key span[aria-hidden="true"]').isVisible()).toBe(true)
    expect(rows[1]!.get('.hist-snap-key span[aria-hidden="true"]').classes()).not.toContain(
      'visually-hidden',
    )
    expect(rows[1]!.get('.hist-snap-key span[aria-hidden="true"]').classes()).not.toContain(
      'hidden',
    )
    expect(rows[1]!.get('.hist-snap-key span[aria-hidden="true"]').text()).toBe('State')
    expect(rows[1]!.findAll('.visually-hidden')[1]!.text()).toBe('active')
    expect(rows[1]!.findAll('span[aria-hidden="true"]')[1]!.isVisible()).toBe(true)
    expect(rows[1]!.findAll('span[aria-hidden="true"]')[1]!.classes()).not.toContain(
      'visually-hidden',
    )
    expect(rows[1]!.findAll('span[aria-hidden="true"]')[1]!.classes()).not.toContain('hidden')
    expect(rows[1]!.findAll('span[aria-hidden="true"]')[1]!.text()).toBe('active')
  })

  it('the snapshot caches per revision — every click after the first fetches nothing', async () => {
    const instruction = await worldInstruction()
    await stageDeletedVariant(instruction, 'Cached', 'The cached body.')
    const calls: string[] = []
    spyRevisionGet(calls)

    const { wrapper } = await openPanel()
    await settleUntil(() => rowByEntity(wrapper, 'Cached') !== undefined)
    const summary = rowByEntity(wrapper, 'Cached')!.find('summary')
    // The first click fetches (the row never ships open — an uncached
    // click is an expand); the drain is the rendered body, never the
    // wire spy.
    await summary.trigger('click')
    await settleUntil(() =>
      rowByEntity(wrapper, 'Cached')!.find('.hist-snap-body').text().includes('The cached body.'),
    )
    const afterFirst = calls.length

    // Collapse and expand again — the cached body re-renders, the wire
    // stays silent either way.
    await summary.trigger('click')
    await summary.trigger('click')
    await flushPromises()

    expect(calls.length).toBe(afterFirst)
    expect(rowByEntity(wrapper, 'Cached')!.find('.hist-snap-body').text()).toContain(
      'The cached body.',
    )
  })
})

describe('HistoryDialog — the restore flow (LIB-027, D-303 readings 5–8)', () => {
  it('restore fires variant_restore for the deleted variant; the row returns, the count steps, the list refetches', async () => {
    const instruction = await worldInstruction()
    const id = await stageDeletedVariant(instruction, 'Comeback', 'The comeback body.')
    const calls: string[] = []
    spyVariantRestore(calls)

    const { wrapper, store } = await openPanel()
    await settleUntil(() => rowByEntity(wrapper, 'Comeback') !== undefined)
    const countBefore = treeVariants(store, instruction.id).length

    await deleteRowByEntity(wrapper, 'Comeback')!.find('.hist-restore-btn').trigger('click')
    await flushPromises()
    // The confirmation names the variant (the delete snapshot's fact).
    const confirmText = restoreConfirm(wrapper)!.find('.modal-text').text()
    expect(confirmText).toContain('Comeback')
    await confirmButton(wrapper, 'restore')!.trigger('click')
    await settleUntil(() => treeVariants(store, instruction.id).length > countBefore)

    // The command carried the captured variant id; the confirm closed.
    expect(calls).toEqual([id])
    expect(restoreConfirm(wrapper)).toBeUndefined()
    // The fold landed: the variant is back in the tree, count in step.
    expect(treeVariants(store, instruction.id).map((variant) => variant.id)).toContain(id)
    // The list refetched: the new restore row sits on top (LIB-026's
    // "each real change adds one version"), the undone delete row
    // gained the Restored chip and lost its button.
    expect(histRows(wrapper)[0]!.find('.hist-op').text()).toBe('restore')
    const deleteRow = histRows(wrapper).find((row) => row.find('.hist-op').text() === 'delete')!
    expect(deleteRow.find('.hist-restored').exists()).toBe(true)
    expect(deleteRow.get('.hist-restored').isVisible()).toBe(true)
    expect(deleteRow.get('.hist-restored').classes()).not.toContain('visually-hidden')
    expect(deleteRow.get('.hist-restored').classes()).not.toContain('hidden')
    expect(deleteRow.find('.hist-restored').text()).toBe('Restored')
    expect(deleteRow.find('.hist-restore-btn').exists()).toBe(false)
    // Focus never dropped to `<body>` (the T-194 discipline, round-1
    // P2-2): the row whose button vanished holds the focus.
    const focused = document.activeElement
    expect(focused instanceof HTMLTableRowElement || focused?.closest('tr') !== null).toBe(true)
    expect(focused instanceof HTMLElement && focused.closest('dialog') !== null).toBe(true)
  })

  it('the refusal (a name an active twin took) surfaces in the panel region and touches nothing', async () => {
    const instruction = await worldInstruction()
    const doomed = await ipc.commands.variantCreate(instruction.id, 'Twin', 'empty')
    await ipc.commands.variantDelete(doomed.id, null)
    await ipc.commands.variantCreate(instruction.id, 'Twin', 'empty')
    const calls: string[] = []
    spyVariantRestore(calls)

    const { wrapper, store } = await openPanel()
    await settleUntil(() => rowByEntity(wrapper, 'Twin') !== undefined)
    const before = JSON.stringify(store.rows)

    await deleteRowByEntity(wrapper, 'Twin')!.find('.hist-restore-btn').trigger('click')
    await flushPromises()
    await confirmButton(wrapper, 'restore')!.trigger('click')
    await settleUntil(() => wrapper.find('.modal-error').exists())

    expect(calls).toEqual([doomed.id])
    // The envelope region rendered (UI-011)…
    expect(wrapper.find('.modal-error').exists()).toBe(true)
    // …and nothing moved: the twin stays sole, the panel stays open.
    expect(JSON.stringify(store.rows)).toBe(before)
    const survivorRow = treeInstructionRow(store, instruction.id)
    expect(survivorRow.variants.filter((variant) => variant.name === 'Twin').length).toBe(1)
    expect(panelDialog(wrapper)).toBeDefined()
  })

  it('cancel closes the confirmation and restores nothing', async () => {
    const instruction = await worldInstruction()
    await stageDeletedVariant(instruction, 'Cancelled', 'The cancelled body.')
    const calls: string[] = []
    spyVariantRestore(calls)

    const { wrapper, store } = await openPanel()
    await settleUntil(() => rowByEntity(wrapper, 'Cancelled') !== undefined)
    const before = JSON.stringify(store.rows)

    await deleteRowByEntity(wrapper, 'Cancelled')!.find('.hist-restore-btn').trigger('click')
    await flushPromises()
    await confirmButton(wrapper, 'cancel')!.trigger('click')
    await flushPromises()

    expect(calls).toEqual([])
    expect(restoreConfirm(wrapper)).toBeUndefined()
    expect(JSON.stringify(store.rows)).toBe(before)
    expect(panelDialog(wrapper)).toBeDefined()
  })

  it('closing the confirmation with its own Esc restores nothing (the close verdict)', async () => {
    const instruction = await worldInstruction()
    await stageDeletedVariant(instruction, 'Escaped', 'The escaped body.')
    const calls: string[] = []
    spyVariantRestore(calls)

    const { wrapper, store } = await openPanel()
    await settleUntil(() => rowByEntity(wrapper, 'Escaped') !== undefined)
    const before = JSON.stringify(store.rows)

    await deleteRowByEntity(wrapper, 'Escaped')!.find('.hist-restore-btn').trigger('click')
    await flushPromises()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()

    expect(calls).toEqual([])
    expect(restoreConfirm(wrapper)).toBeUndefined()
    expect(JSON.stringify(store.rows)).toBe(before)
  })

  it('two restores in one panel session — the second verdict fires (the D-299 round-2 trap)', async () => {
    const instruction = await worldInstruction()
    const first = await stageDeletedVariant(instruction, 'Ghost A', 'Body A.')
    const second = await stageDeletedVariant(instruction, 'Ghost B', 'Body B.')
    const calls: string[] = []
    spyVariantRestore(calls)

    const { wrapper, store } = await openPanel()
    await settleUntil(() => rowByEntity(wrapper, 'Ghost B') !== undefined)

    // Cycle one: restore Ghost A — the drain is the FOLD (the tree
    // carrying the variant), never the wire spy: the spy records the
    // call at least one macrotask before the reload lands (the
    // round-1 P1-1 flake the reviewer reproduced).
    await deleteRowByEntity(wrapper, 'Ghost A')!.find('.hist-restore-btn').trigger('click')
    await flushPromises()
    await confirmButton(wrapper, 'restore')!.trigger('click')
    await settleUntil(() =>
      treeVariants(store, instruction.id).some((variant) => variant.id === first),
    )
    expect(restoreConfirm(wrapper)).toBeUndefined()

    // Cycle two, SAME panel session: the confirm's show() reset the
    // result to null after the first verdict — the watcher must treat
    // that null as the reset, not a verdict, and the second restore
    // must carry its own captured id.
    await deleteRowByEntity(wrapper, 'Ghost B')!.find('.hist-restore-btn').trigger('click')
    await flushPromises()
    expect(restoreConfirm(wrapper)).toBeDefined()
    await confirmButton(wrapper, 'restore')!.trigger('click')
    await settleUntil(() =>
      treeVariants(store, instruction.id).some((variant) => variant.id === second),
    )

    expect(calls).toEqual([first, second])
    expect(treeVariants(store, instruction.id).map((variant) => variant.id)).toContain(second)
  })

  it('the chip and the button are independent facts — a twice-deleted entity', async () => {
    const instruction = await worldInstruction()
    const phoenix = await ipc.commands.variantCreate(instruction.id, 'Phoenix', 'empty')
    await ipc.commands.variantDelete(phoenix.id, null)
    await ipc.commands.variantRestore(phoenix.id)
    await ipc.commands.variantDelete(phoenix.id, null)

    const { wrapper } = await openPanel()
    await settleUntil(() => rowByEntity(wrapper, 'Phoenix') !== undefined)

    // Newest first: delete2, restore1, delete1, create.
    const rows = histRows(wrapper).filter((row) =>
      row.find('.hist-entity').text().includes('Phoenix'),
    )
    expect(rows.map((row) => row.find('.hist-op').text())).toEqual([
      'delete',
      'restore',
      'delete',
      'create',
    ])
    // The undone first deletion: the chip marks it AND the entity is
    // deleted again, so the command stands on that row too.
    const firstDelete = rows[2]!
    expect(firstDelete.find('.hist-restored').exists()).toBe(true)
    expect(firstDelete.find('.hist-restore-btn').exists()).toBe(true)
    // The current deletion: no later restore — the button without the
    // chip.
    const secondDelete = rows[0]!
    expect(secondDelete.find('.hist-restored').exists()).toBe(false)
    expect(secondDelete.find('.hist-restore-btn').exists()).toBe(true)
  })
})

describe('HistoryDialog — the P1 boundary (D-303 reading 11)', () => {
  it('no diff, no rollback: the rendered vocabulary stays Restore variant / Close', async () => {
    const instruction = await worldInstruction()
    await stageDeletedVariant(instruction, 'Boundary', 'The boundary body.')
    await ipc.commands.instructionUpdate(instruction.id, 'Boundary instruction')
    const { wrapper } = await openPanel()
    await settleUntil(() => histRows(wrapper).length === 4)

    // The rich list holds a delete row (the boundary matters exactly
    // where the restore command exists)…
    expect(histRows(wrapper).some((row) => row.find('.hist-op').text() === 'delete')).toBe(true)
    // …and every button the panel can render stays within its own
    // vocabulary — no LIB-028 surface (diff / rollback / version
    // restore) even where a delete row invites one.
    const texts = wrapper.findAll('button').map((button) => button.text())
    expect(texts.length).toBeGreaterThan(0)
    for (const text of texts) {
      expect(['Restore variant', 'Close'].includes(text)).toBe(true)
    }
    // LIB-028's surfaces have no copy to render either way.
    expect(wrapper.text()).not.toContain('Rollback')
    expect(wrapper.text()).not.toContain('Diff')
    expect(wrapper.text()).not.toContain('Restore this version')
  })
})

// --- The world helpers ------------------------------------------------------

/** The world's instruction row from the MOCK state (the staging
 * helper's address). */
async function worldInstruction(): Promise<LibraryInstructionRow> {
  const store = useLibraryStore()
  if (!store.loaded) await store.load()
  const row = store.rows.find((r): r is LibraryInstructionRow => r.kind === 'instruction')
  if (row === undefined) throw new Error('fixture drift: the world holds no instruction')
  return row
}

/** The store tree's variant list of the instruction (the restore's
 * landing). */
function treeVariants(
  store: ReturnType<typeof useLibraryStore>,
  instructionId: string,
): readonly { readonly id: string }[] {
  return treeInstructionRow(store, instructionId).variants
}

function treeInstructionRow(
  store: ReturnType<typeof useLibraryStore>,
  instructionId: string,
): LibraryInstructionRow {
  const row = store.byId.get(instructionId)
  if (row === undefined || row.kind !== 'instruction') throw new Error('row left the tree')
  return row
}

describe('HistoryDialog parity pairs (D-492, T-571)', () => {
  /** The block's AT-read string, guarded against a doubly-hidden name
   * span (the D-492 r1 P2-2 lesson; review r1 P3-1). */
  const atName = (block: DOMWrapper<Element> | Omit<DOMWrapper<Element>, 'exists'>): string => {
    const span = block.get('.visually-hidden')
    expect(span.attributes('aria-hidden')).toBeUndefined()
    return span.text()
  }

  it('the subtitle, headers, cells and the snapshot body name themselves through the pairs', async () => {
    // The walk's convicted th/td class (D-485 fact 3): bare table
    // text exposes empty on the WebKitGTK bridge. Each header and
    // cell names itself through the visually-hidden span; the visible
    // twins are aria-hidden (a healthy engine reads each block once),
    // the Restore button stays interactive — never wrapped. The
    // composed entity name single-sources through displayRows'
    // entityText. A mutant stripping a span (or un-hiding a twin)
    // goes red here.
    const instruction = await worldInstruction()
    await ipc.commands.instructionUpdate(instruction.id, 'Renamed instruction')
    await stageDeletedVariant(instruction, 'Scratch', 'The versioned body.')
    const { wrapper } = await openPanel()
    await settleUntil(() => histRows(wrapper).length === 4)

    const subtitle = wrapper.get('p.hist-subtitle')
    expect(atName(subtitle)).toBe(
      'A version is created only on a real change; up to 200 versions per entity, the oldest beyond that are deleted.',
    )
    expect(subtitle.get('span[aria-hidden="true"]').isVisible()).toBe(true)
    expect(subtitle.get('span[aria-hidden="true"]').classes()).not.toContain('visually-hidden')
    expect(subtitle.get('span[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(subtitle.get('span[aria-hidden="true"]').text()).toBe(
      'A version is created only on a real change; up to 200 versions per entity, the oldest beyond that are deleted.',
    )

    const headers = wrapper.findAll('thead th')
    expect(headers.map((th) => atName(th))).toEqual([
      '#',
      'When',
      'Operation',
      'Entity',
      'Snapshot',
    ])
    expect(headers.every((th) => th.get('span[aria-hidden="true"]').isVisible())).toBe(true)
    expect(headers.flatMap((th) => th.get('span[aria-hidden="true"]').classes())).not.toContain(
      'visually-hidden',
    )
    expect(headers.flatMap((th) => th.get('span[aria-hidden="true"]').classes())).not.toContain(
      'hidden',
    )
    expect(headers.map((th) => th.get('span[aria-hidden="true"]').text())).toEqual([
      '#',
      'When',
      'Operation',
      'Entity',
      'Snapshot',
    ])

    const rows = histRows(wrapper)
    const deleteRow = rows[0]!
    // The delete row: the composed entity pair names the variant (the
    // name it died with), the op chip is the twin.
    expect(atName(deleteRow.get('.hist-entity'))).toBe('Scratch')
    expect(deleteRow.get('.hist-entity > span[aria-hidden="true"]').isVisible()).toBe(true)
    expect(deleteRow.get('.hist-entity > span[aria-hidden="true"]').classes()).not.toContain(
      'visually-hidden',
    )
    expect(deleteRow.get('.hist-entity > span[aria-hidden="true"]').classes()).not.toContain(
      'hidden',
    )
    expect(deleteRow.get('.hist-entity > span[aria-hidden="true"]').text()).toBe('Scratch')
    expect(atName(deleteRow.get('.hist-op-cell'))).toBe('delete')
    expect(deleteRow.get('.hist-op[aria-hidden="true"]').isVisible()).toBe(true)
    expect(deleteRow.get('.hist-op[aria-hidden="true"]').classes()).not.toContain('visually-hidden')
    expect(deleteRow.get('.hist-op[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(deleteRow.get('.hist-op[aria-hidden="true"]').text()).toBe('delete')
    expect(deleteRow.get('.hist-no span[aria-hidden="true"]').isVisible()).toBe(true)
    expect(deleteRow.get('.hist-no span[aria-hidden="true"]').classes()).not.toContain(
      'visually-hidden',
    )
    expect(deleteRow.get('.hist-no span[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(deleteRow.get('.hist-no span[aria-hidden="true"]').text()).toBe(
      atName(deleteRow.get('.hist-no')),
    )
    expect(deleteRow.get('.hist-when span[aria-hidden="true"]').isVisible()).toBe(true)
    expect(deleteRow.get('.hist-when span[aria-hidden="true"]').classes()).not.toContain(
      'visually-hidden',
    )
    expect(deleteRow.get('.hist-when span[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(deleteRow.get('.hist-when span[aria-hidden="true"]').text()).toBe(
      atName(deleteRow.get('.hist-when')),
    )
    // The Restore button is a control, not part of the cell's name —
    // it stays interactive (never aria-hidden).
    expect(deleteRow.get('.hist-restore-btn').attributes('aria-hidden')).toBeUndefined()

    // The instruction row: the composed entity pair names the word.
    const instructionRow = rows[rows.length - 1]!
    expect(atName(instructionRow.get('.hist-entity'))).toBe('Instruction')
    expect(instructionRow.get('.hist-entity > span[aria-hidden="true"]').isVisible()).toBe(true)
    expect(instructionRow.get('.hist-entity > span[aria-hidden="true"]').classes()).not.toContain(
      'visually-hidden',
    )
    expect(instructionRow.get('.hist-entity > span[aria-hidden="true"]').classes()).not.toContain(
      'hidden',
    )
    expect(instructionRow.get('.hist-entity > span[aria-hidden="true"]').text()).toBe('Instruction')

    // The snapshot body (the version view's content surface): the
    // key/value pairs and the variant text's pre carry the pairs.
    await deleteRow.find('.hist-snap summary').trigger('click')
    await settleUntil(() => deleteRow.find('.hist-snap-text').exists())
    const snapText = deleteRow.get('.hist-snap-text')
    expect(atName(snapText)).toBe('The versioned body.')
    expect(snapText.get('span[aria-hidden="true"]').isVisible()).toBe(true)
    expect(snapText.get('span[aria-hidden="true"]').classes()).not.toContain('visually-hidden')
    expect(snapText.get('span[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(snapText.get('span[aria-hidden="true"]').text()).toBe('The versioned body.')
    const snapRow = deleteRow.findAll('.hist-snap-row')[0]!
    expect(atName(snapRow.get('.hist-snap-key'))).toBe('Name')
    expect(snapRow.get('.hist-snap-key span[aria-hidden="true"]').isVisible()).toBe(true)
    expect(snapRow.get('.hist-snap-key span[aria-hidden="true"]').classes()).not.toContain(
      'visually-hidden',
    )
    expect(snapRow.get('.hist-snap-key span[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(snapRow.get('.hist-snap-key span[aria-hidden="true"]').text()).toBe('Name')
    // The value's pair names the snapshot fact (the variant name the
    // entity died with).
    expect(atName(snapRow.findAll('span')[3]!)).toBe('Scratch')
    expect(snapRow.findAll('span[aria-hidden="true"]')[1]!.isVisible()).toBe(true)
    expect(snapRow.findAll('span[aria-hidden="true"]')[1]!.classes()).not.toContain(
      'visually-hidden',
    )
    expect(snapRow.findAll('span[aria-hidden="true"]')[1]!.classes()).not.toContain('hidden')
    expect(snapRow.findAll('span[aria-hidden="true"]')[1]!.text()).toBe('Scratch')
  })
})
