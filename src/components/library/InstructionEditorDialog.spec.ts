// The editor's variant actions (T-193; the T-190 Preview acceptance
// rides along): the card's "done" lines — the two actions write
// through the library store (the Add pair with the first free
// "Variant N" name, both arms; Make-main moves the badge and the store
// flags), the star gate follows the typed name and text LIVE ("the
// star enables the moment the variant has both a name and a body and
// disables again when either is cleared" — LIB-036's own acceptance
// literal), the tooltip names the reason, and the selection is the
// variant's ID (R5: adding cannot shift it; the deliberate move to the
// created id comes from the store action's answer).
//
// The dialog is mounted over a controlled fixture world through the
// T-149 dialog contract (a real useDialog state shown with the
// payload), the backend is the vitest mock, and the store is the
// dialog's data source (D-290 reading 1): the world is a small pinned
// fixture profile loaded into the library store, the payload names the
// picked row's id, and every assertion reads the DOM the user sees
// plus the store's tree (the write's landing — the folds the dialog
// consumes). Two pins read shipped sources from disk (the
// EditorVariantList.spec.ts pattern — the files ARE the artifacts).
//
// @ts-expect-error node builtins are not part of the src tsconfig
// project (it declares no node types; adding them is a tsconfig change
// outside this task's file scope). At runtime vitest runs in Node, so
// the import resolves — once node types are added this directive
// becomes unused and typecheck FAILS until it is deleted (the cue to
// remove it).
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import InstructionEditorDialog from './InstructionEditorDialog.vue'
import { useDialog, type Dialog } from '../ui/useDialog'
import type { AppDialogs } from '../ui/app-dialogs'
import { useLibraryStore } from '../../stores/library/store'
import type { LibraryInstructionRow, LibraryVariantRow } from '../../stores/library/types'
import { ipc } from '../../ipc'
import { mockState, resetMockState } from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'
import { i18n } from '../../i18n'

/** A small pinned world: 2 projects, 3 instructions with two variants
 * each (Main + Variant 1, both filled), no assignments — the variant
 * actions state their own pairs (the §5.7 posture). */
const PROFILE: FixtureProfile = {
  seed: 22,
  projects: 2,
  instructions: 3,
  headings: 1,
  assignments: 0,
  archivedProjects: 0,
  variantsPerInstruction: 2,
  exclusions: 0,
}

type EditorDialog = Dialog<
  AppDialogs['library.editor']['payload'],
  AppDialogs['library.editor']['result']
>

const mounted: VueWrapper[] = []
const dialogs: EditorDialog[] = []

beforeEach(() => {
  setActivePinia(createPinia())
  resetMockState(PROFILE)
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  dialogs.splice(0)
})

/** Loads the store, opens the editor on the picked instruction (the
 * first row by default) and mounts the dialog — the shape the owner
 * binds. The initial `variant_get` fetch rides the returned flush. */
async function openEditor(
  pick?: (rows: readonly LibraryInstructionRow[]) => LibraryInstructionRow | undefined,
  payloadExtra?: Partial<AppDialogs['library.editor']['payload']>,
): Promise<{
  wrapper: VueWrapper
  store: ReturnType<typeof useLibraryStore>
  row: LibraryInstructionRow
}> {
  const store = useLibraryStore()
  await store.load()
  const rows = store.rows.filter((r): r is LibraryInstructionRow => r.kind === 'instruction')
  const row = pick ? (pick(rows) ?? rows[0]!) : rows[0]!
  const dialog = useDialog<
    AppDialogs['library.editor']['payload'],
    AppDialogs['library.editor']['result']
  >()
  dialog.show({ instructionId: row.id, ...payloadExtra })
  const wrapper = mount(InstructionEditorDialog, {
    // Attached: the focus pins (the add's name-field landing, the
    // make-main's promoted-row landing) need a connected document —
    // focus() is inert for detached trees, the BaseModal.spec pattern.
    attachTo: document.body,
    global: { plugins: [i18n] },
    props: { dialog },
  })
  await flushPromises()
  mounted.push(wrapper)
  dialogs.push(dialog)
  return { wrapper, store, row }
}

/** The dialog's variant list rows — the select buttons in display
 * order. */
const rowButtons = (wrapper: VueWrapper) => wrapper.findAll('.ie-variant-row .ie-variant-item')

/** The rows' star buttons in display order. */
const stars = (wrapper: VueWrapper) => wrapper.findAll('.ie-variant-row .cell-icon--main')

/** The row DIV holding a given select button (the badge/mark read
 * within it). */
const rowOf = (wrapper: VueWrapper, index: number) => wrapper.findAll('.ie-variant-row')[index]!

/** The variant-name input (EditorFields' second field). */
const variantNameInput = (wrapper: VueWrapper) => wrapper.findAll('input[type="text"]')[1]!

/** The pressed row's index, or -1. */
const pressedIndex = (wrapper: VueWrapper): number =>
  rowButtons(wrapper).findIndex((button) => button.attributes('aria-pressed') === 'true')

/** The store row's variant list, narrowed (heading rows carry none). */
function variantsOf(
  store: ReturnType<typeof useLibraryStore>,
  id: string,
): readonly LibraryVariantRow[] {
  const row = store.byId.get(id)
  if (row === undefined || row.kind !== 'instruction') throw new Error('row left')
  return row.variants
}

/**
 * Settles the macrotask queue, bounded by the named predicate: the
 * mock's write path records each real library change through
 * `recordMockRevision`, whose snapshot hash runs REAL webcrypto
 * (`crypto.subtle.digest` — a libuv round-trip a microtask flush does
 * not wait for). Every write assertion drains with its own predicate
 * (the fold the dialog consumes); exceeding the bound fails the setup
 * loudly instead of passing on a race.
 */
async function settleUntil(predicate: () => boolean): Promise<void> {
  for (let round = 0; round < 100; round += 1) {
    await flushPromises()
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error('the write did not settle within the drain bound')
}

describe('InstructionEditorDialog — the Preview tab acceptance (T-190)', () => {
  /** Clicks the dialog's Preview tab and lets the command's answer
   * land. The tab previews the LIVE draft since T-193 (the D-262
   * dialog-wiring follow-up): the test types the fence first. */
  const openPreview = async (wrapper: VueWrapper): Promise<void> => {
    await wrapper.get('textarea').setValue('Before.\n\n```js\nlet x = 1\n')
    await wrapper.findAll('[role="tab"]')[1]?.trigger('click')
    await flushPromises()
  }

  const saveButton = (wrapper: VueWrapper): HTMLButtonElement | undefined =>
    wrapper.findAll('button').find((button) => button.attributes('value') === 'save')?.element as
      HTMLButtonElement | undefined

  it('shows the warnings and keeps Save available', async () => {
    // The text ends inside an open fence: the mock answers with the
    // unclosed-fence warning for the opening line (3), the panel
    // shows it — and Save stays an enabled submit. The acceptance's
    // literal: предупреждения видны, Save доступен.
    const { wrapper } = await openEditor()
    await openPreview(wrapper)
    const warnings = wrapper.get('.ie-warnings-list')
    expect(warnings.attributes('hidden')).toBeUndefined()
    expect(warnings.get('li').text()).toBe('Unclosed code block starting at line 3')
    expect(wrapper.get('.ie-preview').text()).toContain('Before.')

    const save = saveButton(wrapper)
    expect(save).toBeDefined()
    expect(save?.disabled).toBe(false)
    expect(save?.hasAttribute('disabled')).toBe(false)
    expect(save?.textContent).toBe('Save')
  })

  it('keeps Save available on clean text too', async () => {
    const { wrapper } = await openEditor()
    await wrapper.get('textarea').setValue('Just a paragraph.')
    await wrapper.findAll('[role="tab"]')[1]?.trigger('click')
    await flushPromises()
    expect(wrapper.get('.ie-warnings-list').attributes('hidden')).toBeDefined()
    expect(wrapper.get('.ie-warnings .ps-hint').text()).toBe('No Markdown warnings.')
    const save = saveButton(wrapper)
    expect(save).toBeDefined()
    expect(save?.disabled).toBe(false)
  })
})

describe('InstructionEditorDialog — the Add flow (LIB-017)', () => {
  it('adds an empty variant with the first free name and selects it by ID', async () => {
    const { wrapper, store, row } = await openEditor()
    // The world names the instruction's variants Main + Variant 1 —
    // the first free name is "Variant 2" (LIB-017's literal).
    const addButtons = wrapper.findAll('.ie-add-row button')

    await addButtons[1]!.trigger('click')
    await settleUntil(() => variantsOf(store, row.id).length === 3)

    const storeRow = store.byId.get(row.id)
    if (storeRow === undefined || storeRow.kind !== 'instruction') throw new Error('row left')
    expect(storeRow.variantCount).toBe(3)
    const created = storeRow.variants[storeRow.variants.length - 1]!
    expect(created.name).toBe('Variant 2')
    expect(created.isEmpty).toBe(true)
    expect(created.isMain).toBe(false)

    // The created id IS the selection (R5: the id from the answer,
    // never a position) — the pressed row is the created one, the
    // name field shows the created name, the field shows the empty
    // text, and the list carries the new row.
    const createdIndex = storeRow.variants.length - 1
    expect(rowButtons(wrapper)[createdIndex]!.text()).toContain('Variant 2')
    expect(pressedIndex(wrapper)).toBe(createdIndex)
    expect(variantNameInput(wrapper).element as HTMLInputElement).toHaveProperty(
      'value',
      'Variant 2',
    )
    expect(wrapper.get('textarea').element as HTMLTextAreaElement).toHaveProperty('value', '')
    // The demo's landing: focus moves to the name field, its text
    // selected — a variant is added to be edited.
    expect(document.activeElement).toBe(variantNameInput(wrapper).element)
  })

  it('adds a copy of the main — the copy is not empty', async () => {
    const { wrapper, store, row } = await openEditor()
    const addButtons = wrapper.findAll('.ie-add-row button')

    await addButtons[0]!.trigger('click')
    await settleUntil(() => variantsOf(store, row.id).length === 3)

    const storeRow = store.byId.get(row.id)
    if (storeRow === undefined || storeRow.kind !== 'instruction') throw new Error('row left')
    const created = storeRow.variants[storeRow.variants.length - 1]!
    expect(created.name).toBe('Variant 2')
    // The copy arm copies the main's CURRENT stored text — the flag
    // inherits the main row's own wire verdict (not empty here).
    expect(created.isEmpty).toBe(false)
    // The created row renders unmarked, and its fetched text is the
    // copy's body (the main's content), shown in the field.
    const createdIndex = storeRow.variants.length - 1
    expect(rowButtons(wrapper)[createdIndex]!.classes()).not.toContain('ie-variant-empty')
    await flushPromises()
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value.length).toBeGreaterThan(0)
  })

  it('computes the first free name NOCASE — a stored lowercase twin is skipped', async () => {
    const { wrapper, store, row } = await openEditor()
    // A variant named 'variant 2' (NOCASE twin of "Variant 2") — the
    // add must take "Variant 3" (the command's uniqueness rule).
    await ipc.commands.variantCreate(row.id, 'variant 2', 'empty')
    await store.load()
    await flushPromises()

    const addButtons = wrapper.findAll('.ie-add-row button')
    await addButtons[1]!.trigger('click')
    await settleUntil(() => variantsOf(store, row.id).length === 4)

    const storeRow = store.byId.get(row.id)
    if (storeRow === undefined || storeRow.kind !== 'instruction') throw new Error('row left')
    expect(storeRow.variants[storeRow.variants.length - 1]!.name).toBe('Variant 3')
  })

  it('a refused add surfaces the envelope in the error region and touches nothing', async () => {
    const { wrapper, store, row } = await openEditor()
    const before = JSON.stringify(store.byId.get(row.id))
    // The refusal path's presentation is the dialog's duty (the store
    // returns the outcome untouched, its own spec pins the envelope):
    // the canned refusal rides a store-action stub (D-272: the stub
    // replaces the action outright — no self-re-entry).
    const envelope = {
      code: 'E_VALIDATION',
      message_key: 'errors.validation',
      params: { field: 'name', value: 'Variant 2' },
      details: null,
    } as const
    vi.spyOn(store, 'createVariant').mockResolvedValueOnce({ ok: false, error: envelope })

    const addButtons = wrapper.findAll('.ie-add-row button')
    await addButtons[1]!.trigger('click')
    await flushPromises()

    expect(wrapper.get('.modal-error').text()).toContain('Variant 2')
    // Nothing added, nothing selected: the refusal touched nothing.
    expect(JSON.stringify(store.byId.get(row.id))).toBe(before)
    expect(pressedIndex(wrapper)).toBe(0)
  })
})

describe('InstructionEditorDialog — the Make-main flow (LIB-036)', () => {
  it('promotes the variant: the badge moves, the store flags follow, the selection stays', async () => {
    const { wrapper, store, row } = await openEditor()
    // Select the alternative (index 1), then click its star — the
    // world's alternatives are named and filled, so it is enabled.
    await rowButtons(wrapper)[1]!.trigger('click')
    await flushPromises()
    expect(stars(wrapper)[1]!.attributes('disabled')).toBeUndefined()

    await stars(wrapper)[1]!.trigger('click')
    await flushPromises()

    const storeRow = store.byId.get(row.id)
    if (storeRow === undefined || storeRow.kind !== 'instruction') throw new Error('row left')
    const promoted = storeRow.variants[1]!
    expect(promoted.isMain).toBe(true)
    expect(storeRow.variants[0]!.isMain).toBe(false)
    expect(storeRow.variants.filter((variant) => variant.isMain)).toHaveLength(1)

    // The badge rides the promoted row — which LIB-002's display rule
    // moves to the TOP of the list in the same derivation (the store
    // keeps creation order; the editor renders main-first). The old
    // main's badge is gone, keeping its position.
    expect(rowOf(wrapper, 0).find('.ie-main-badge').exists()).toBe(true)
    expect(rowOf(wrapper, 1).find('.ie-main-badge').exists()).toBe(false)
    // The selection STAYS on the promoted variant — id-keyed, no
    // shift; the row moved, the identity did not.
    expect(pressedIndex(wrapper)).toBe(0)
    // Focus does not drop to body when the launching star turns
    // disabled: the promoted row's select button holds it (found by
    // the id, not by a stale position).
    expect(document.activeElement).toBe(rowButtons(wrapper)[0]!.element)
  })

  it("the current main's star is disabled with the already-main tooltip", async () => {
    const { wrapper } = await openEditor()
    expect(stars(wrapper)[0]!.attributes('disabled')).toBeDefined()
    expect(stars(wrapper)[0]!.attributes('aria-label')).toBe('Already the main variant')
  })

  it('promoting again after an add still lands focus — the row query is live, not a cached list', async () => {
    // The add-then-promote order re-renders the rows between the two
    // focusRow calls: a button list cached at the first call would miss
    // the new row and drop focus to body — the exact outcome the seam
    // exists to prevent.
    const { wrapper, store, row } = await openEditor()
    await stars(wrapper)[1]!.trigger('click')
    await settleUntil(() => variantsOf(store, row.id)[1]!.isMain === true)

    // The copy arm: the staged row is named and filled, so its star is
    // enabled for the second promote (the empty arm's star would gate
    // on the draft — the LIB-036 gate doing its job).
    const addButtons = wrapper.findAll('.ie-add-row button')
    await addButtons[0]!.trigger('click')
    await settleUntil(() => variantsOf(store, row.id).length === 3)

    await stars(wrapper)[2]!.trigger('click')
    await settleUntil(() => variantsOf(store, row.id)[2]!.isMain === true)

    // The freshly promoted row is the display's first (LIB-002); the
    // selection and the focus follow the id there.
    expect(pressedIndex(wrapper)).toBe(0)
    expect(document.activeElement).toBe(rowButtons(wrapper)[0]!.element)
  })
})

describe('InstructionEditorDialog — the live star gate (LIB-036)', () => {
  it('the star follows the typed text live — disabling when the body clears, enabling when it returns', async () => {
    const { wrapper } = await openEditor()
    // The selected alternative starts named and filled: enabled.
    await rowButtons(wrapper)[1]!.trigger('click')
    await flushPromises()
    expect(stars(wrapper)[1]!.attributes('disabled')).toBeUndefined()

    // Clear the text: the star disables LIVE — the row renders the
    // empty marking, and the tooltip names the reason.
    await wrapper.get('textarea').setValue('')
    expect(stars(wrapper)[1]!.attributes('disabled')).toBeDefined()
    expect(stars(wrapper)[1]!.attributes('aria-label')).toBe(
      'An empty variant — no name or no text — cannot be made main',
    )
    expect(rowOf(wrapper, 1).find('.empty-mark').exists()).toBe(true)

    // Type the body back: the star enables the moment there is a body.
    await wrapper.get('textarea').setValue('A fresh body.')
    expect(stars(wrapper)[1]!.attributes('disabled')).toBeUndefined()
    expect(rowOf(wrapper, 1).find('.empty-mark').exists()).toBe(false)
  })

  it('a whitespace-only body keeps the star disabled — the draft mirrors the D-13 oracle', async () => {
    const { wrapper } = await openEditor()
    await rowButtons(wrapper)[1]!.trigger('click')
    await flushPromises()

    // "   " outputs no text (ALG-002): the naive `=== ''` derivation
    // would enable the star into the backend's LIB-036 refusal.
    await wrapper.get('textarea').setValue('   ')
    expect(stars(wrapper)[1]!.attributes('disabled')).toBeDefined()
  })

  it('an NBSP-only body is CONTENT — the D-13 whitespace class is ASCII-only, the star enables', async () => {
    // D-269 reading 4's verified edge: ALG-002's whitespace class is
    // ASCII-only (space, \t, \n, \f, \r) — NBSP (U+00A0) is CONTENT,
    // so an NBSP-only body is NOT empty and the backend would accept
    // the promotion. The gate must agree with the oracle it mirrors —
    // a `String.trim()`-spelled mirror reads the NBSP as whitespace
    // and disables a star the backend would honor (JS trim strips
    // NBSP; the oracle does not).
    const { wrapper } = await openEditor()
    await rowButtons(wrapper)[1]!.trigger('click')
    await flushPromises()

    await wrapper.get('textarea').setValue('\u{00A0}')
    expect(stars(wrapper)[1]!.attributes('disabled')).toBeUndefined()
  })

  it('the star follows the typed name live — disabling on a cleared name, enabling on a filled one', async () => {
    const { wrapper } = await openEditor()
    await rowButtons(wrapper)[1]!.trigger('click')
    await flushPromises()
    expect(stars(wrapper)[1]!.attributes('disabled')).toBeUndefined()

    await variantNameInput(wrapper).setValue('')
    expect(stars(wrapper)[1]!.attributes('disabled')).toBeDefined()

    await variantNameInput(wrapper).setValue('Renamed')
    expect(stars(wrapper)[1]!.attributes('disabled')).toBeUndefined()
    // The list row's label follows the draft too.
    expect(rowButtons(wrapper)[1]!.text()).toContain('Renamed')
  })

  it('the emptied main keeps its badge while empty (LIB-036) — already-main, still first', async () => {
    const { wrapper, store, row } = await openEditor()
    // Stage the LIB-036 tolerated state: the main emptied through the
    // mock's own update (an empty variant is a legal stored state;
    // the update records a revision — real webcrypto — so the staged
    // await is the real command), then the read re-trues the tree.
    const main = row.variants[0]!
    await ipc.commands.variantUpdate(main.id, null, '')
    await store.load()
    await flushPromises()

    // The selected main's emptiness rides the DRAFT, and the draft is
    // the open-time fetch — behind the staged write. Re-selecting
    // re-keys the draft (select the alternative, then the main), the
    // fetch lands the emptied body, and the overlay marks the row.
    await rowButtons(wrapper)[1]!.trigger('click')
    await flushPromises()
    await rowButtons(wrapper)[0]!.trigger('click')
    await flushPromises()

    const mainRow = rowOf(wrapper, 0)
    expect(mainRow.find('.ie-main-badge').exists()).toBe(true)
    // The empty class hook rides the row's select button.
    expect(mainRow.find('.ie-variant-item').classes()).toContain('ie-variant-empty')
    // The star stays disabled for the current main — the badge's
    // emptiness does not re-enable promotion of OTHER rows' fact.
    expect(stars(wrapper)[0]!.attributes('disabled')).toBeDefined()
  })
})

describe('InstructionEditorDialog — the selection and the draft (R5, D-262)', () => {
  it('switching the selection re-keys both drafts — the name and the fetched text follow', async () => {
    const { wrapper, row } = await openEditor()
    const alternative = row.variants[1]!
    const stored = mockState().library.find(
      (item) => item.kind === 'instruction' && item.id === row.id,
    )
    if (stored === undefined || stored.kind !== 'instruction') throw new Error('row left')

    await rowButtons(wrapper)[1]!.trigger('click')
    await flushPromises()

    expect(variantNameInput(wrapper).element as HTMLInputElement).toHaveProperty(
      'value',
      alternative.name,
    )
    const expected = stored.variants.find((variant) => variant.id === alternative.id)
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe(expected?.content)
  })

  it('the draft the dialog owns drives the preview tab (the D-262 follow-up lands)', async () => {
    const { wrapper } = await openEditor()
    await wrapper.get('textarea').setValue('Draft preview body.')
    await wrapper.findAll('[role="tab"]')[1]?.trigger('click')
    await flushPromises()
    expect(wrapper.get('.ie-preview').text()).toContain('Draft preview body.')
  })
})

describe('InstructionEditorDialog — the custom mode keeps its payload text (MAIN-007)', () => {
  it('seeds the field from the payload customText — the selection fetch never runs over it', async () => {
    // The custom editor's field holds the CELL's stored custom text
    // (MAIN-007), not a variant body: the selection machinery (and its
    // variant_get read) must stay idle — the flush after mount would
    // otherwise land the main variant's body over the payload text.
    const { wrapper } = await openEditor(undefined, {
      mode: 'custom',
      projectName: 'quotameter',
      customText: 'Stored per-project text.',
      customBaseLabel: 'Fixture — Main',
    })
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe(
      'Stored per-project text.',
    )
    // The stored text differs from the base variant's body — the
    // distinguishing fact a fetch-over would clobber. The placeholder
    // is the custom mode's own (the mode drives the field's framing).
    expect(wrapper.get('textarea').attributes('placeholder')).toBe(
      'Write the custom instruction text…',
    )
  })
})

describe('InstructionEditorDialog — the LIB-036 refusal end-to-end (the defensive surface)', () => {
  it('Make main on a typed-but-unsaved body meets the real refusal — the envelope surfaces, flags stand', async () => {
    // The recorded interim seam (D-290 reading 4's boundary): the live
    // gate is DRAFT-based — the acceptance literal demands the star
    // follow the typed text — while variant_set_main judges the
    // STORED bytes, which the save card has not landed yet. So the
    // enabled star on a stored-empty variant walks into the backend's
    // LIB-036 refusal; the dialog surfaces its envelope in the error
    // region and the store's flags stand untouched.
    const { wrapper, store, row } = await openEditor()
    const addButtons = wrapper.findAll('.ie-add-row button')
    await addButtons[1]!.trigger('click')
    await settleUntil(() => variantsOf(store, row.id).length === 3)

    // Fill the draft: name and body — the star enables (the live
    // gate's own literal).
    await variantNameInput(wrapper).setValue('Named now')
    await wrapper.get('textarea').setValue('Typed but unsaved.')
    expect(stars(wrapper)[2]!.attributes('disabled')).toBeUndefined()

    await stars(wrapper)[2]!.trigger('click')
    await settleUntil(() => wrapper.find('.modal-error').exists())

    // The typed envelope's code renders; the tree's flags untouched.
    expect(wrapper.find('.modal-error').text()).toContain('E_VALIDATION')
    const storeRow = store.byId.get(row.id)
    if (storeRow === undefined || storeRow.kind !== 'instruction') throw new Error('row left')
    expect(storeRow.variants.filter((variant) => variant.isMain)).toHaveLength(1)
    expect(storeRow.variants[0]!.isMain).toBe(true)
  })
})

describe('InstructionEditorDialog — the lifted oracle stays the mock twin (source pin)', () => {
  it('the ALG-002 mirror in variant-text.ts equals the mock layer regex, byte for byte', () => {
    // The lift (D-290 reading 4) copied the mock's T-358 twin into the
    // shared non-mock module; nothing at runtime ties the two — the
    // source scan does (the CSS-source-pin pattern). A future edit of
    // either side drifts this pin instead of the semantics.
    const readSource = (relative: string): string =>
      readFileSync(new URL(relative, import.meta.url), 'utf8')
    const literal = /const OUTPUTS_NO_TEXT = (\/.*\/u)/
    const shared = readSource('./variant-text.ts').match(literal)?.[1]
    const mock = readSource('../../ipc/mock/commands.ts').match(literal)?.[1]
    expect(shared).toBeDefined()
    expect(mock).toBeDefined()
    expect(shared).toBe(mock)
  })
})

describe('InstructionEditorDialog — the fetch rejection outside the wire contract', () => {
  it('propagates loudly — never dressed as a presentable error region', async () => {
    // D-290 reading 2's posture: the §7.10 envelope surfaces in the
    // error region; a rejection that is not an envelope is a wiring
    // bug and propagates (the void'd selection fetch leaves it as an
    // unhandled rejection — the loudness), the region showing nothing
    // that would pretend the lie is presentable.
    const { wrapper, row } = await openEditor()
    const seen: unknown[] = []
    const onUnhandled = (reason: unknown): void => {
      seen.push(reason)
    }
    // Node's process global is untyped here (the same tsconfig gap the
    // node:fs import carries a directive for) — the runtime IS Node
    // under vitest, and unhandledRejection is the wiring bug's bell.
    const nodeProcess = globalThis as unknown as {
      process: {
        on: (event: string, handler: (reason: unknown) => void) => void
        off: (event: string, handler: (reason: unknown) => void) => void
      }
    }
    nodeProcess.process.on('unhandledRejection', onUnhandled)
    try {
      vi.spyOn(ipc.commands, 'variantGet').mockRejectedValueOnce('a wiring bug, not an envelope')
      await rowButtons(wrapper)[1]!.trigger('click')
      await flushPromises()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(seen).toContain('a wiring bug, not an envelope')
      expect(wrapper.find('.modal-error').exists()).toBe(false)
      void row
    } finally {
      nodeProcess.process.off('unhandledRejection', onUnhandled)
    }
  })
})
