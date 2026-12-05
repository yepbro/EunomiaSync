// The create-instruction dialog (T-185): the card's done-when — the
// name duplicate and the reserved-marker line show as FIELD errors,
// the first top-level section is preselected, the no-headings select
// is disabled, and the picked heading id rides `section` (the row
// lands at that section's end, D-188). The dialog is mounted over the
// controlled mock world through the T-149 dialog contract (the T-214
// shell-local owner shape: a real useDialog state shown with no
// payload), the store is the data source (the served tree the select
// reads), and every assertion reads the DOM the user sees plus the
// store's tree (the write's landing — the reload the dialog closes
// on). The §6.9 live verdicts are the editor family's shared arms
// (D-309 reading 3) — their own spec pins the arms; this spec pins
// the window's behavior over them.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import CreateInstructionDialog from './CreateInstructionDialog.vue'
import type { CreateInstructionResult } from './CreateInstructionDialog.vue'
import { useDialog, type Dialog } from '../ui/useDialog'
import { useLibraryStore } from '../../stores/library/store'
import { ipc } from '../../ipc'
import { mockState, resetMockState, type MockLibraryRow } from '../../ipc/mock/state'
import { mockAppError } from '../../ipc/mock/errors'
import type { FixtureProfile } from '../../ipc/fixtures/generator'
import { i18n } from '../../i18n'

/** An empty instruction/headings world — every test seeds its own
 * library rows by hand (the §5.7 posture: the test owns the facts, no
 * fixture baseline leaks in; the mock layer's own placement spec uses
 * the same hand-built rows). */
const PROFILE: FixtureProfile = {
  seed: 7,
  projects: 1,
  instructions: 0,
  headings: 0,
  assignments: 0,
  archivedProjects: 0,
  variantsPerInstruction: 1,
  exclusions: 0,
}

const TS = '2026-11-20T09:00:00.000Z'

/** One hand-built heading row (ids, positions and levels chosen by
 * the test — the mock layer's own builder twin). */
function headingRow(
  id: string,
  position: number,
  level: 2 | 3 | 4 | 5 | 6,
  title: string,
): MockLibraryRow {
  return {
    kind: 'heading',
    id,
    position,
    headingLevel: level,
    title,
    state: 'active',
    createdAt: TS,
    updatedAt: TS,
  }
}

/** One hand-built instruction row with its active `Main` variant. */
function instructionRow(
  id: string,
  position: number,
  title: string,
  state: 'active' | 'hidden' = 'active',
): MockLibraryRow {
  return {
    kind: 'instruction',
    id,
    position,
    title,
    state,
    variants: [
      {
        id: `${id}-main`,
        name: 'Main',
        content: `${title} body.`,
        isMain: true,
        state: 'active',
        createdAt: TS,
        updatedAt: TS,
        deletedAt: null,
      },
    ],
    createdAt: TS,
    updatedAt: TS,
  }
}

/** Replaces the world's library with the test's rows. */
function seedWorld(rows: readonly MockLibraryRow[]): void {
  mockState().library = [...rows]
}

type CreateDialog = Dialog<void, CreateInstructionResult>

const mounted: VueWrapper[] = []

beforeEach(() => {
  setActivePinia(createPinia())
  resetMockState(PROFILE)
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

/**
 * Opens the create window the way the shell owner does (the T-214
 * shape): the store optionally preloaded, a real useDialog state
 * shown payload-less, the component mounted attached. The dialog's
 * own read rides the returned flushes.
 */
async function openCreate(options: { readonly preload?: boolean } = {}): Promise<{
  wrapper: VueWrapper
  store: ReturnType<typeof useLibraryStore>
  dialog: CreateDialog
}> {
  const store = useLibraryStore()
  if (options.preload !== false) await store.load()
  const dialog = useDialog<void, CreateInstructionResult>()
  dialog.show(undefined)
  const wrapper = mount(CreateInstructionDialog, {
    // Attached: the BaseModal open/focus flow and the document-level
    // Esc listener need a connected document (the BaseModal.spec
    // pattern).
    attachTo: document.body,
    global: { plugins: [i18n] },
    props: { dialog },
  })
  await flushPromises()
  await flushPromises()
  mounted.push(wrapper)
  return { wrapper, store, dialog }
}

/** The name input (the dialog's only `input[type="text"]`). */
const nameInput = (wrapper: VueWrapper) => wrapper.find('input[type="text"]')

/** The section select. */
const sectionSelect = (wrapper: VueWrapper) => wrapper.find('select')

/** The section select's option labels (raw textContent — the NBSP
 * indent is significant). */
const optionLabels = (wrapper: VueWrapper) =>
  wrapper.findAll('select option').map((option) => option.element.textContent ?? '')

/** The Save / Cancel buttons (the text is the catalog copy). */
const buttonByText = (wrapper: VueWrapper, text: string) =>
  wrapper.findAll('button').find((button) => button.text() === text)

/** The Save button. */
const saveButton = (wrapper: VueWrapper) => buttonByText(wrapper, 'Save')

/** The visible field error paragraph beside the name input. */
const nameErrorParagraph = (wrapper: VueWrapper) => wrapper.find('input[type="text"] + p.ps-error')
// The paragraph reads through its parity name span (D-492/T-571 —
// the textContent carries the pair twice), and the span must stay
// visible to AT: a doubly-hidden name span would silence the field's
// describedby target while the reads still pass (review r2 P3-2).
const nameErrorText = (wrapper: VueWrapper) => {
  const span = nameErrorParagraph(wrapper).get('.visually-hidden')
  expect(span.attributes('aria-hidden')).toBeUndefined()
  return span.text()
}

/**
 * Settles the macrotask queue, bounded by the named predicate: the
 * mock's write path records each real library change through
 * `recordMockRevision`, whose snapshot hash runs REAL webcrypto — a
 * libuv round trip a bare microtask flush misses (the editor spec's
 * helper, byte-identical). Exceeding the bound fails the setup
 * loudly instead of passing on a race.
 */
async function settleUntil(predicate: () => boolean): Promise<void> {
  for (let round = 0; round < 100; round += 1) {
    await flushPromises()
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error('settleUntil: the predicate never held')
}

/** The store tree's (kind, title) sequence — the placement oracle. */
function treeShape(store: ReturnType<typeof useLibraryStore>): string[] {
  return store.rows.map((row) => `${row.kind}:${row.title}`)
}

/** The unsaved-changes guard's dialog element (the editor spec's
 * finder twin — the guard mounts on top of the create window while
 * the window itself stays open; the h2 title tells the two dialogs
 * apart). */
const guardDialog = (wrapper: VueWrapper) =>
  wrapper
    .findAll('dialog')
    .find((dialog) => dialog.element.querySelector('h2')?.textContent === 'Unsaved changes')
    ?.element as HTMLDialogElement | undefined

/** The guard's verdict button (keep/discard). */
const guardButton = (wrapper: VueWrapper, value: string) =>
  wrapper
    .findAll('dialog')
    .find((dialog) => dialog.element.querySelector('h2')?.textContent === 'Unsaved changes')
    ?.findAll('button')
    .find((button) => button.attributes('value') === value)

describe('CreateInstructionDialog — the section select (LIB-002 create mode, S3)', () => {
  it('serves the headings in wire order, indented by level, with the first top-level one preselected', async () => {
    const h1 = 'h-1'
    const h2 = 'h-2'
    const h3 = 'h-3'
    seedWorld([
      headingRow(h1, 1, 2, 'General'),
      instructionRow('a-1', 2, 'Alpha'),
      headingRow(h2, 3, 3, 'Nested'),
      instructionRow('a-2', 4, 'Beta'),
      headingRow(h3, 5, 2, 'Ops'),
      instructionRow('a-3', 6, 'Gamma'),
    ])
    const { wrapper } = await openCreate()
    const select = sectionSelect(wrapper)
    // Enabled, all three headings, in wire order, the nested one
    // indented two NBSPs (depth 1 — the demo's fillSectionPicker
    // oracle: NBSP × depth×2, depth = level−2).
    expect(select.attributes('disabled')).toBeUndefined()
    expect(optionLabels(wrapper)).toEqual(['General', '\u00A0\u00A0Nested', 'Ops'])
    // The FIRST top-level heading is the preselection — not the
    // first option when the tree opens with a top-level row above a
    // deeper one, and not the last.
    expect((select.element as HTMLSelectElement).value).toBe(h1)
  })

  it('without a top-level heading the first option is the preselection (a level-skip tree)', async () => {
    const deep = 'h-deep'
    seedWorld([headingRow(deep, 1, 3, 'Skipped level')])
    const { wrapper } = await openCreate()
    // The demo's `!picked → options[0]` arm: no level-2 heading
    // exists, so the first served heading is the honest default.
    expect((sectionSelect(wrapper).element as HTMLSelectElement).value).toBe(deep)
  })

  it('the first TOP-LEVEL heading wins even when the tree opens deeper (the discriminating world)', async () => {
    // The AC's discriminating case (round-1 review P1-1): the first
    // OPTION is a level-3 heading while a level-2 one stands later —
    // "first option" and "first top-level" diverge here, so this pin
    // is the one a wrong implementation reddens (the wire-order test's
    // world starts with a top-level heading, where the two rules
    // coincide).
    seedWorld([
      headingRow('h-deep', 1, 3, 'Skipped level'),
      instructionRow('a-1', 2, 'Alpha'),
      headingRow('h-root', 3, 2, 'Root'),
    ])
    const { wrapper } = await openCreate()
    expect((sectionSelect(wrapper).element as HTMLSelectElement).value).toBe('h-root')
  })

  it('with no headings the select is disabled and shows "(no sections)"; the create lands at the table end', async () => {
    seedWorld([instructionRow('a-1', 1, 'Alpha')])
    const { wrapper, store, dialog } = await openCreate()
    const select = sectionSelect(wrapper)
    expect(select.attributes('disabled')).toBeDefined()
    expect(optionLabels(wrapper)).toEqual(['(no sections)'])

    await nameInput(wrapper).setValue('Solo')
    await saveButton(wrapper)!.trigger('click')
    await settleUntil(() =>
      store.rows.some((row) => row.kind === 'instruction' && row.title === 'Solo'),
    )
    // The window closed with 'save'; the row is the table's LAST row
    // (D-188's root arm: with no headings the whole table is root).
    expect(dialog.open).toBe(false)
    expect(dialog.result).toBe('save')
    expect(treeShape(store)).toEqual(['instruction:Alpha', 'instruction:Solo'])
  })
})

describe('CreateInstructionDialog — the send (the picked id rides `section`, D-188)', () => {
  it('sends the drafts as typed with the picked heading id in the section parameter', async () => {
    const h2 = 'h-2'
    seedWorld([
      headingRow('h-1', 1, 2, 'General'),
      instructionRow('a-1', 2, 'Alpha'),
      headingRow(h2, 3, 3, 'Nested'),
      instructionRow('a-2', 4, 'Beta'),
    ])
    const real = ipc.commands.instructionCreate
    const calls: Array<{ name: string; text: string; section: string | null }> = []
    // The captured-original passthrough (the D-272 rule: the stub
    // never re-enters a spy — it calls the ORIGINAL and records the
    // send shape).
    ipc.commands.instructionCreate = (name, text, section) => {
      calls.push({ name, text, section })
      return real(name, text, section)
    }
    try {
      const { wrapper, dialog } = await openCreate()
      // The drafts send AS TYPED: no client trim, no CRLF fold — the
      // backend owns both (D-296 reading 3's authority posture).
      await sectionSelect(wrapper).setValue(h2)
      await nameInput(wrapper).setValue('  Padded kid  ')
      await wrapper.find('textarea').setValue('Text\r\nbody')
      await saveButton(wrapper)!.trigger('click')
      await settleUntil(() => dialog.open === false)
      expect(calls).toHaveLength(1)
      expect(calls[0]).toEqual({ name: '  Padded kid  ', text: 'Text\r\nbody', section: h2 })
      expect(dialog.result).toBe('save')
    } finally {
      ipc.commands.instructionCreate = real
    }
  })

  it("a successful create lands the row at the picked section's END and refreshes the store tree", async () => {
    const h2 = 'h-2'
    seedWorld([
      headingRow('h-1', 1, 2, 'General'),
      instructionRow('a-1', 2, 'Alpha'),
      headingRow(h2, 3, 3, 'Nested'),
      instructionRow('a-2', 4, 'Beta'),
      headingRow('h-3', 5, 2, 'Ops'),
      instructionRow('a-3', 6, 'Gamma'),
    ])
    const { wrapper, store, dialog } = await openCreate()
    await sectionSelect(wrapper).setValue(h2)
    await nameInput(wrapper).setValue('New kid')
    await saveButton(wrapper)!.trigger('click')
    await settleUntil(() =>
      store.rows.some((row) => row.kind === 'instruction' && row.title === 'New kid'),
    )
    // The section's END: after the last item of the picked heading's
    // range (Beta), before the next heading of level ≤ its own (Ops,
    // D-188's ALG-060 rule) — the served order the reload lands.
    expect(treeShape(store)).toEqual([
      'heading:General',
      'instruction:Alpha',
      'heading:Nested',
      'instruction:Beta',
      'instruction:New kid',
      'heading:Ops',
      'instruction:Gamma',
    ])
    // The created pair: the row carries its `Main` variant (LIB-002).
    const created = store.rows.find(
      (row): row is Extract<typeof row, { kind: 'instruction' }> =>
        row.kind === 'instruction' && row.title === 'New kid',
    )
    expect(created?.variantCount).toBe(1)
    expect(created?.variants[0]?.name).toBe('Main')
    // The window closed with 'save' — the tree was already re-trued
    // by the store action's reload (the receipt names no row facts).
    expect(dialog.open).toBe(false)
    expect(dialog.result).toBe('save')
  })
})

describe('CreateInstructionDialog — the §6.9 field errors (the card AC arms)', () => {
  it('a duplicate name among visible instructions marks the name field live — a hidden twin does not', async () => {
    seedWorld([instructionRow('a-1', 1, 'Alpha'), instructionRow('a-2', 2, 'Concealed', 'hidden')])
    const { wrapper } = await openCreate()
    // The visible twin collides NOCASE (§6.9: among the VISIBLE
    // instructions).
    await nameInput(wrapper).setValue('alpha')
    expect(nameInput(wrapper).attributes('aria-invalid')).toBe('true')
    expect(nameErrorText(wrapper)).toBe(
      'A visible instruction already carries this name (case-insensitive).',
    )
    // The visible twin carries the same message aria-hidden
    // (D-492/T-571; review r1 P2-4).
    expect(nameErrorParagraph(wrapper).get('span[aria-hidden="true"]').text()).toBe(
      'A visible instruction already carries this name (case-insensitive).',
    )
    // The HIDDEN twin is not a collision partner — the field clears.
    await nameInput(wrapper).setValue('concealed')
    expect(nameInput(wrapper).attributes('aria-invalid')).toBe('false')
    expect(nameErrorParagraph(wrapper).exists()).toBe(false)
  })

  it('the real duplicate refusal shows at the field: the world drifted behind the window, the send answers at the name', async () => {
    seedWorld([instructionRow('a-1', 1, 'Alpha')])
    const { wrapper, store, dialog } = await openCreate()
    // The drift: a NEW visible instruction added to the WORLD after
    // the window opened (the store's loaded tree does not hold it, so
    // the live verdict reads the name as legal — the honest drift
    // path, the editor's D-296 arm).
    mockState().library.push(instructionRow('a-2', 2, 'Zeta'))
    await nameInput(wrapper).setValue('Zeta')
    // The live verdict is silent (the store's tree does not hold the
    // drifted row): the field reads legal.
    expect(nameInput(wrapper).attributes('aria-invalid')).toBe('false')
    await saveButton(wrapper)!.trigger('click')
    await settleUntil(() => nameInput(wrapper).attributes('aria-invalid') === 'true')
    // The refusal is a FIELD error — not the region — and nothing was
    // stored. The field copy is the §6.9 RULE text (the envelope's
    // `reason` prose never renders, NFR-006; the editor's landed
    // mapping shape — D-296 reading 3).
    expect(nameErrorText(wrapper)).toBe(
      'The instruction name needs 1–200 characters, one line, and must be unique among the visible instructions (case-insensitive).',
    )
    // The twin too (review r1 P2-4).
    expect(nameErrorParagraph(wrapper).get('span[aria-hidden="true"]').text()).toBe(
      'The instruction name needs 1–200 characters, one line, and must be unique among the visible instructions (case-insensitive).',
    )
    expect(wrapper.find('.modal-error').exists()).toBe(false)
    expect(dialog.open).toBe(true)
    expect(store.rows.some((row) => row.kind === 'instruction' && row.title === 'Alpha')).toBe(true)
    expect(store.rows).toHaveLength(1)
  })

  it('the reserved marker line marks the text field live and the real refusal keeps it there with its line number', async () => {
    seedWorld([instructionRow('a-1', 1, 'Alpha')])
    const { wrapper, store, dialog } = await openCreate()
    await nameInput(wrapper).setValue('Fresh name')
    const textarea = wrapper.find('textarea')
    await textarea.setValue('before\n<!-- EUNOMIASYNC:BEGIN -->')
    // The live marking (LIB-002's own sentence): aria-invalid and the
    // built form's line number (the marker is line 2 behind 'before').
    expect(textarea.attributes('aria-invalid')).toBe('true')
    expect(wrapper.find('textarea ~ p.ps-error:not([hidden])').text()).toContain('(2)')
    // The send refuses (the real mock's E_CONTENT_RESERVED, field
    // `text`) and maps back to the field — the window stays open,
    // nothing stored. The save's settle is the Save button's rest
    // lifting (the announced state — T-507/D-447 — released).
    await saveButton(wrapper)!.trigger('click')
    await settleUntil(() => saveButton(wrapper)!.attributes('aria-disabled') === undefined)
    expect(dialog.open).toBe(true)
    expect(wrapper.find('.modal-error').exists()).toBe(false)
    expect(wrapper.find('textarea ~ p.ps-error:not([hidden])').text()).toContain('(2)')
    expect(store.rows).toHaveLength(1)
  })

  it("a refused E_CONTENT_RESERVED maps its envelope line to the text field (the create vocabulary, not the editor's)", async () => {
    seedWorld([instructionRow('a-1', 1, 'Alpha')])
    const real = ipc.commands.instructionCreate
    // The create command's marker refusal names field `text` (the
    // editor's variant_update vocabulary names `variant_text` — the
    // dialog's own mapper consumes THIS shape, D-309 reading 4). The
    // line 7 cannot come from the live walk over a two-line draft —
    // the rendered 7 proves the ENVELOPE's line landed.
    ipc.commands.instructionCreate = () =>
      Promise.reject({
        code: 'E_CONTENT_RESERVED',
        message_key: 'errors.content_reserved',
        params: { field: 'text', marker: '<!-- EUNOMIASYNC:BEGIN -->', line: '7' },
        details: null,
      })
    try {
      const { wrapper, dialog } = await openCreate()
      await nameInput(wrapper).setValue('Fresh name')
      await wrapper.find('textarea').setValue('clean draft')
      await saveButton(wrapper)!.trigger('click')
      await settleUntil(() => Boolean(wrapper.find('textarea ~ p.ps-error:not([hidden])').text()))
      expect(wrapper.find('textarea ~ p.ps-error:not([hidden])').text()).toContain('(7)')
      expect(dialog.open).toBe(true)
    } finally {
      ipc.commands.instructionCreate = real
    }
  })

  it('a refusal the vocabulary does not field (the section arm) surfaces in the region, not at a field', async () => {
    seedWorld([headingRow('h-1', 1, 2, 'General')])
    const real = ipc.commands.instructionCreate
    ipc.commands.instructionCreate = () =>
      Promise.reject({
        code: 'E_VALIDATION',
        message_key: 'errors.validation',
        params: { field: 'section', value: 'h-1', reason: 'no row with this id' },
        details: null,
      })
    try {
      const { wrapper, dialog } = await openCreate()
      await nameInput(wrapper).setValue('Fresh name')
      await saveButton(wrapper)!.trigger('click')
      await settleUntil(() => wrapper.find('.modal-error').exists())
      // The region carries it; no field is marked; the window stays
      // open (UI-011; the unfielded-vocabulary posture, D-309
      // reading 4).
      expect(wrapper.find('.modal-error').text()).not.toBe('')
      expect(nameInput(wrapper).attributes('aria-invalid')).toBe('false')
      expect(dialog.open).toBe(true)
    } finally {
      ipc.commands.instructionCreate = real
    }
  })
})

describe('CreateInstructionDialog — the window contract', () => {
  it('fetches its own data on open: an unloaded store fills the select after the read lands', async () => {
    seedWorld([headingRow('h-1', 1, 2, 'General'), instructionRow('a-1', 2, 'Alpha')])
    const { wrapper, store } = await openCreate({ preload: false })
    // The window's own read (the Activity-window posture, D-309
    // reading 6): the options appear once it lands — nothing preloaded
    // them (the helper skipped the store load; the world carries one
    // heading, so one option).
    await settleUntil(() => optionLabels(wrapper).length === 1)
    expect(store.loaded).toBe(true)
    expect((sectionSelect(wrapper).element as HTMLSelectElement).value).toBe('h-1')
  })

  it('a failed read leaves the disabled arm standing, the envelope in the region, and the send gated off', async () => {
    const real = ipc.commands.libraryGet
    const realCreate = ipc.commands.instructionCreate
    const calls: unknown[] = []
    ipc.commands.libraryGet = () =>
      Promise.reject({
        code: 'E_DB_CORRUPT',
        message_key: 'errors.db_corrupt',
        params: {},
        details: null,
      })
    // The captured-original passthrough (the D-272 rule): the gate's
    // proof is that this is never reached.
    ipc.commands.instructionCreate = (...args) => {
      calls.push(args)
      return realCreate(...(args as Parameters<typeof realCreate>))
    }
    try {
      const { wrapper, store, dialog } = await openCreate({ preload: false })
      await settleUntil(() => store.loadFailed)
      expect(sectionSelect(wrapper).attributes('disabled')).toBeDefined()
      expect(optionLabels(wrapper)).toEqual(['(no sections)'])
      expect(wrapper.find('.modal-error').exists()).toBe(true)
      // The read gate (round-1 review P2-1): the tree is UNKNOWN —
      // the disabled arm here means "never read", not "no headings",
      // so Save rests and a click sends nothing (a blind send would
      // be D-188's root arm: the table TOP, not the end).
      expect(saveButton(wrapper)!.attributes('disabled')).toBeDefined()
      await nameInput(wrapper).setValue('Blind name')
      await saveButton(wrapper)!.trigger('click')
      await flushPromises()
      expect(calls).toHaveLength(0)
      expect(dialog.open).toBe(true)
    } finally {
      ipc.commands.libraryGet = real
      ipc.commands.instructionCreate = realCreate
    }
  })

  it('a CLEAN Cancel closes with cancel and a CLEAN Esc closes with close; nothing is sent', async () => {
    // The clean-close oracle (T-431 moved the dirty arms to the guard
    // battery): no drafts typed, both close paths close right away and
    // no close path ever sends the create.
    seedWorld([headingRow('h-1', 1, 2, 'General')])
    const real = ipc.commands.instructionCreate
    const calls: unknown[] = []
    ipc.commands.instructionCreate = (...args) => {
      calls.push(args)
      return real(...args)
    }
    try {
      const cancelCase = await openCreate()
      await buttonByText(cancelCase.wrapper, 'Cancel')!.trigger('click')
      await flushPromises()
      expect(cancelCase.dialog.open).toBe(false)
      expect(cancelCase.dialog.result).toBe('cancel')

      const escCase = await openCreate()
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await flushPromises()
      expect(escCase.dialog.open).toBe(false)
      expect(escCase.dialog.result).toBe('close')
      // No close path ever sent the create.
      expect(calls).toHaveLength(0)
    } finally {
      ipc.commands.instructionCreate = real
    }
  })

  it('Enter in the name input saves', async () => {
    seedWorld([instructionRow('a-1', 1, 'Alpha')])
    const { wrapper, store, dialog } = await openCreate()
    await nameInput(wrapper).setValue('From Enter')
    await nameInput(wrapper).trigger('keydown', { key: 'Enter' })
    await settleUntil(() => dialog.open === false)
    expect(dialog.result).toBe('save')
    expect(store.rows.some((row) => row.kind === 'instruction' && row.title === 'From Enter')).toBe(
      true,
    )
  })

  it('a second open of the same dialog state starts clean and stores again (the two-cycle pin)', async () => {
    // The D-299 round-2 class (round-1 review P3-1): useDialog.show()
    // resets the result but nothing else — the clean reopen here is
    // the REMOUNT's work (App.vue's v-if), so the pin replays exactly
    // that: one Dialog state, two show/hide cycles, a fresh component
    // per cycle.
    seedWorld([headingRow('h-1', 1, 2, 'General')])
    const { wrapper, store, dialog } = await openCreate()
    await nameInput(wrapper).setValue('First')
    await saveButton(wrapper)!.trigger('click')
    await settleUntil(
      () => dialog.open === false && store.rows.some((row) => row.title === 'First'),
    )
    wrapper.unmount()
    mounted.splice(mounted.indexOf(wrapper), 1)
    dialog.show(undefined)
    const second = mount(CreateInstructionDialog, {
      attachTo: document.body,
      global: { plugins: [i18n] },
      props: { dialog },
    })
    mounted.push(second)
    await flushPromises()
    await flushPromises()
    // The drafts are the fresh mount's own: the first cycle's typed
    // name is gone, the read is served (the select holds the heading).
    expect((nameInput(second).element as HTMLInputElement).value).toBe('')
    expect((sectionSelect(second).element as HTMLSelectElement).value).toBe('h-1')
    await nameInput(second).setValue('Second')
    await saveButton(second)!.trigger('click')
    await settleUntil(
      () => dialog.open === false && store.rows.some((row) => row.title === 'Second'),
    )
    expect(store.rows.some((row) => row.title === 'First')).toBe(true)
    expect(dialog.result).toBe('save')
  })

  it('while a create is in flight the region is one guarded region: the controls rest and Esc is held', async () => {
    seedWorld([headingRow('h-1', 1, 2, 'General')])
    const real = ipc.commands.instructionCreate
    let release: (() => void) | null = null
    const gated = new Promise<Awaited<ReturnType<typeof ipc.commands.instructionCreate>>>(
      (resolve) => {
        release = () => resolve({ instruction_id: 'i-x', variant_id: 'v-x', position: 1 })
      },
    )
    ipc.commands.instructionCreate = () => gated
    try {
      const { wrapper, dialog } = await openCreate()
      await nameInput(wrapper).setValue('Held name')
      await saveButton(wrapper)!.trigger('click')
      await flushPromises()
      // The guarded region (rule 7): the fields rest with the action
      // buttons. SINCE T-507/D-447 the rest is the ANNOUNCED state —
      // the buttons and the text freeze keep focusability
      // (`disabled` false, `aria-disabled` true, the input/textarea
      // `readonly`), only the section select keeps its native
      // disable (the recorded deviation: no reachable live
      // transition, D-447 reading 3).
      expect(saveButton(wrapper)!.attributes('disabled')).toBeUndefined()
      expect(saveButton(wrapper)!.attributes('aria-disabled')).toBe('true')
      expect(saveButton(wrapper)!.classes('btn-resting')).toBe(true)
      expect(buttonByText(wrapper, 'Cancel')!.attributes('disabled')).toBeUndefined()
      expect(buttonByText(wrapper, 'Cancel')!.attributes('aria-disabled')).toBe('true')
      expect(buttonByText(wrapper, 'Cancel')!.classes('btn-resting')).toBe(true)
      expect((nameInput(wrapper).element as HTMLInputElement).disabled).toBe(false)
      expect((nameInput(wrapper).element as HTMLInputElement).readOnly).toBe(true)
      expect(nameInput(wrapper).attributes('aria-disabled')).toBe('true')
      expect(sectionSelect(wrapper).attributes('disabled')).toBeDefined()
      const held = wrapper.find('textarea').element as HTMLTextAreaElement
      expect(held.disabled).toBe(false)
      expect(held.readOnly).toBe(true)
      expect(wrapper.find('textarea').attributes('aria-disabled')).toBe('true')
      // The guard pins: forced Save and Cancel clicks during the held
      // create re-send nothing (the held flight rode the outer stub;
      // any re-send would land THIS counter) and close nothing (the
      // handlers' own guards are the block the announcement cannot
      // carry).
      let reSends = 0
      const outerCreate = ipc.commands.instructionCreate
      ipc.commands.instructionCreate = () => {
        reSends += 1
        return gated
      }
      try {
        saveButton(wrapper)!.trigger('click')
        buttonByText(wrapper, 'Cancel')!.trigger('click')
        await flushPromises()
        expect(reSends).toBe(0)
        expect(dialog.open).toBe(true)
        expect(dialog.result).toBeNull()
      } finally {
        ipc.commands.instructionCreate = outerCreate
      }
      // Esc is held until the command settles — held means no guard
      // question either (the saving arm precedes the dirty arm; a
      // guard mounting over the in-flight write would redden here).
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await flushPromises()
      expect(guardDialog(wrapper)).toBeUndefined()
      expect(dialog.open).toBe(true)
      // The release completes the create and closes with 'save'.
      release!()
      await settleUntil(() => dialog.open === false)
      expect(dialog.result).toBe('save')
    } finally {
      ipc.commands.instructionCreate = real
    }
  })

  it('a refused create lifts the rest with the window standing (the settle pin)', async () => {
    seedWorld([headingRow('h-1', 1, 2, 'General')])
    // The gate rejects the envelope on release: the refusal keeps the
    // window open, so the settled rest's LIFT is observable (the
    // close-on-success arm's window is gone at settle).
    let release!: () => void
    const gated = new Promise<Awaited<ReturnType<typeof ipc.commands.instructionCreate>>>(
      (_, reject) => {
        release = () => reject(mockAppError('E_DB_LOCKED', 'errors.db_locked'))
      },
    )
    const real = ipc.commands.instructionCreate
    ipc.commands.instructionCreate = () => gated
    try {
      const { wrapper, dialog } = await openCreate()
      await nameInput(wrapper).setValue('Refused name')
      await saveButton(wrapper)!.trigger('click')
      await flushPromises()
      // Held: the rest stands (the announcement, the dim class).
      expect(saveButton(wrapper)!.attributes('aria-disabled')).toBe('true')
      expect(saveButton(wrapper)!.classes('btn-resting')).toBe(true)
      release!()
      await flushPromises()
      await flushPromises()
      // The settle pin: the rest lifted with the window standing.
      expect(dialog.open).toBe(true)
      expect(dialog.result).toBeNull()
      expect((saveButton(wrapper)!.element as HTMLButtonElement).disabled).toBe(false)
      expect(saveButton(wrapper)!.attributes('aria-disabled')).toBeUndefined()
      expect(saveButton(wrapper)!.classes('btn-resting')).toBe(false)
      expect((nameInput(wrapper).element as HTMLInputElement).readOnly).toBe(false)
    } finally {
      ipc.commands.instructionCreate = real
    }
  })
})

describe('CreateInstructionDialog — closing with unsaved changes confirms (UI-003, T-431/D-387)', () => {
  it('a typed name makes Cancel ask; Keep editing stays with the draft intact and the focus on the text field', async () => {
    seedWorld([instructionRow('a-1', 1, 'Alpha')])
    const { wrapper, dialog } = await openCreate()
    await nameInput(wrapper).setValue('Typed name')

    await buttonByText(wrapper, 'Cancel')!.trigger('click')
    await flushPromises()
    // The guard is up; the close is parked — nothing resolved yet.
    const guard = guardDialog(wrapper)
    expect(guard).toBeDefined()
    expect(guard?.open).toBe(true)
    expect(dialog.result).toBeNull()
    expect(dialog.open).toBe(true)

    await guardButton(wrapper, 'keep')!.trigger('click')
    await flushPromises()
    // The window stays, the guard gone, the draft intact, the focus
    // on the text field — the next keystroke edits the draft the user
    // kept (the T-420 keep arm).
    expect(guardDialog(wrapper)).toBeUndefined()
    expect(dialog.open).toBe(true)
    expect(dialog.result).toBeNull()
    expect((nameInput(wrapper).element as HTMLInputElement).value).toBe('Typed name')
    expect(document.activeElement).toBe(wrapper.find('textarea').element)
  })

  it('typed text without a name asks the same way over Esc', async () => {
    seedWorld([instructionRow('a-1', 1, 'Alpha')])
    const { wrapper, dialog } = await openCreate()
    await wrapper.find('textarea').setValue('Typed but unsaved.')

    // The window's owned Esc flow (BaseModal's document-level capture
    // listener; a real keydown event).
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    const guard = guardDialog(wrapper)
    expect(guard).toBeDefined()
    expect(guard?.open).toBe(true)
    expect(dialog.result).toBeNull()
    expect(dialog.open).toBe(true)

    // Keep: the window stays, the text draft intact.
    await guardButton(wrapper, 'keep')!.trigger('click')
    await flushPromises()
    expect(guardDialog(wrapper)).toBeUndefined()
    expect(dialog.open).toBe(true)
    expect(dialog.result).toBeNull()
    expect((wrapper.find('textarea').element as HTMLTextAreaElement).value).toBe(
      'Typed but unsaved.',
    )
  })

  it('a clean window never asks — both close paths close right away and no guard ever mounts', async () => {
    seedWorld([instructionRow('a-1', 1, 'Alpha')])
    const cancelCase = await openCreate()
    expect(guardDialog(cancelCase.wrapper)).toBeUndefined()
    await buttonByText(cancelCase.wrapper, 'Cancel')!.trigger('click')
    await flushPromises()
    expect(guardDialog(cancelCase.wrapper)).toBeUndefined()
    expect(cancelCase.dialog.open).toBe(false)
    expect(cancelCase.dialog.result).toBe('cancel')

    const escCase = await openCreate()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    expect(guardDialog(escCase.wrapper)).toBeUndefined()
    expect(escCase.dialog.open).toBe(false)
    expect(escCase.dialog.result).toBe('close')
  })

  it("Discard closes with the CANCEL origin's result and sends nothing", async () => {
    seedWorld([instructionRow('a-1', 1, 'Alpha')])
    const real = ipc.commands.instructionCreate
    const calls: unknown[] = []
    // The captured-original passthrough (the D-272 rule): the proof is
    // that the create is never reached from a Discard.
    ipc.commands.instructionCreate = (...args) => {
      calls.push(args)
      return real(...args)
    }
    try {
      const { wrapper, store, dialog } = await openCreate()
      await nameInput(wrapper).setValue('Typed name')
      await buttonByText(wrapper, 'Cancel')!.trigger('click')
      await flushPromises()
      expect(guardDialog(wrapper)).toBeDefined()

      await guardButton(wrapper, 'discard')!.trigger('click')
      await flushPromises()
      // The origin's result — the user asked to cancel, not to
      // close-by-Esc; the draft dies, nothing sent, nothing stored.
      expect(dialog.open).toBe(false)
      expect(dialog.result).toBe('cancel')
      expect(guardDialog(wrapper)).toBeUndefined()
      expect(calls).toHaveLength(0)
      expect(store.rows).toHaveLength(1)
      expect(store.rows[0]?.kind === 'instruction' && store.rows[0]?.title).toBe('Alpha')
    } finally {
      ipc.commands.instructionCreate = real
    }
  })

  it('the repeated Esc asks the same question — the guard own Esc keeps the window; Discard closes with "close"', async () => {
    seedWorld([instructionRow('a-1', 1, 'Alpha')])
    const real = ipc.commands.instructionCreate
    const calls: unknown[] = []
    // The captured-original passthrough (the D-272 rule): both Discard
    // origins' nothing-sent claim rides THIS oracle (the review round
    // added the Esc-origin arm).
    ipc.commands.instructionCreate = (...args) => {
      calls.push(args)
      return real(...args)
    }
    try {
      const { wrapper, dialog } = await openCreate()
      await nameInput(wrapper).setValue('Typed name')

      // Esc over the dirty draft: the guard opens.
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await flushPromises()
      expect(guardDialog(wrapper)).toBeDefined()
      expect(dialog.result).toBeNull()

      // The guard's own Esc: BaseModal's topmost-dialog rule — the
      // guard closes itself, the window stays, and the focus lands on
      // the text field (D-387 reading 4 covers BOTH stay-verdicts).
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await flushPromises()
      expect(guardDialog(wrapper)).toBeUndefined()
      expect(dialog.open).toBe(true)
      expect(dialog.result).toBeNull()
      expect(document.activeElement).toBe(wrapper.find('textarea').element)

      // One more Esc asks the same question again; Discard now closes
      // with the ESC origin's result — and still nothing sent.
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await flushPromises()
      expect(guardDialog(wrapper)).toBeDefined()
      await guardButton(wrapper, 'discard')!.trigger('click')
      await flushPromises()
      expect(dialog.open).toBe(false)
      expect(dialog.result).toBe('close')
      expect(calls).toHaveLength(0)
    } finally {
      ipc.commands.instructionCreate = real
    }
  })

  it('a refusal is not dirty state: the section-refusal region standing over a cleared draft closes without the question', async () => {
    seedWorld([instructionRow('a-1', 1, 'Alpha')])
    const real = ipc.commands.instructionCreate
    ipc.commands.instructionCreate = () =>
      Promise.reject({
        code: 'E_VALIDATION',
        message_key: 'errors.validation',
        params: { field: 'section', value: 'h-1', reason: 'no row with this id' },
        details: null,
      })
    try {
      const { wrapper, dialog } = await openCreate()
      await nameInput(wrapper).setValue('Fresh name')
      await saveButton(wrapper)!.trigger('click')
      await settleUntil(() => wrapper.find('.modal-error').exists())
      // The refusal stands in the region (unfielded, the D-309
      // reading-4 posture). The user clears the typed draft back —
      // the field refusals clear with the edit (the landed behavior),
      // the region error may stay — yet nothing typed would be lost.
      await nameInput(wrapper).setValue('')
      await flushPromises()
      expect(wrapper.find('.modal-error').exists()).toBe(true)

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await flushPromises()
      // No guard question: the dirty verdict reads the DRAFTS only
      // (D-387 reading 2) — the clean close lands.
      expect(guardDialog(wrapper)).toBeUndefined()
      expect(dialog.open).toBe(false)
      expect(dialog.result).toBe('close')
    } finally {
      ipc.commands.instructionCreate = real
    }
  })
})
