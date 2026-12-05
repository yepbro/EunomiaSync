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
import EditorVariantList from './EditorVariantList.vue'
import { useDialog, type Dialog } from '../ui/useDialog'
import type { AppDialogs } from '../ui/app-dialogs'
import { useLibraryStore } from '../../stores/library/store'
import type { LibraryInstructionRow, LibraryVariantRow } from '../../stores/library/types'
import { ipc } from '../../ipc'
import { mockAppError } from '../../ipc/mock/errors'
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
  /** The dialog state (the typed result reads ride it). */
  dialog: EditorDialog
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
  return { wrapper, store, row, dialog }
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
    // The li's text reads through its parity name span (T-577 — the
    // textContent carries the pair twice).
    expect(warnings.get('li').get('.visually-hidden').text()).toBe(
      'Unclosed code block starting at line 3',
    )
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
    // The hint's text reads through its parity name span (T-577 —
    // the textContent carries the pair twice).
    expect(wrapper.get('.ie-warnings .ps-hint .visually-hidden').text()).toBe(
      'No Markdown warnings.',
    )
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
      projectId: mockState().projects[0]!.id,
      mode: 'custom',
      projectName: 'quotameter',
      customText: 'Stored per-project text.',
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
    // D-290 reading 2's posture, re-trued by the D-464 sweep: the
    // §7.10 envelope surfaces in the error region; a rejection that
    // is not an envelope is a wiring bug and stays loud — since the
    // sweep it reaches the fire-and-forget seam's console.error (the
    // D-435 single point, the reason as the structured second
    // argument), and the region shows nothing that would pretend the
    // lie is presentable. The process-level bell is the negative pin:
    // no unhandled rejection exists anymore.
    const { wrapper, row } = await openEditor()
    const seen: unknown[] = []
    const onUnhandled = (reason: unknown): void => {
      seen.push(reason)
    }
    // Node's process global is untyped here (the same tsconfig gap the
    // node:fs import carries a directive for) — the runtime IS Node
    // under vitest, and unhandledRejection was the wiring bug's bell
    // before the seam took over.
    const nodeProcess = globalThis as unknown as {
      process: {
        on: (event: string, handler: (reason: unknown) => void) => void
        off: (event: string, handler: (reason: unknown) => void) => void
      }
    }
    nodeProcess.process.on('unhandledRejection', onUnhandled)
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      vi.spyOn(ipc.commands, 'variantGet').mockRejectedValueOnce('a wiring bug, not an envelope')
      await rowButtons(wrapper)[1]!.trigger('click')
      await flushPromises()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(errorSpy).toHaveBeenCalledWith(
        'a fire-and-forget promise rejected',
        'a wiring bug, not an envelope',
      )
      expect(seen).toEqual([])
      expect(wrapper.find('.modal-error').exists()).toBe(false)
      void row
    } finally {
      nodeProcess.process.off('unhandledRejection', onUnhandled)
    }
  })
})

// ---------------------------------------------------------------------------
// T-192: the save flow, the field-level refusals, and the guarded
// close (D-296). The same fixture world as the T-193 battery: the
// dialog over the store, the mock behind it, every write assertion
// drained with settleUntil.
// ---------------------------------------------------------------------------

/** The instruction-name input (EditorFields' first field). */
const instructionNameInput = (wrapper: VueWrapper) => wrapper.findAll('input[type="text"]')[0]!

/** The action button by its value (Save/Cancel; both type="button"
 * since T-192 — the async save and the guarded close cannot survive a
 * native submit). */
const buttonByValue = (wrapper: VueWrapper, value: string) =>
  wrapper.findAll('button').find((button) => button.attributes('value') === value)

/** The unsaved-changes guard's dialog element (the editor's own
 * chain — mounted on top of the editor while it stays open). */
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

const storedInstruction = (id: string) => {
  const row = mockState().library.find((item) => item.kind === 'instruction' && item.id === id)
  if (row === undefined || row.kind !== 'instruction') throw new Error('row left the mock world')
  return row
}

describe('InstructionEditorDialog — the structural test (T-186 criterion)', () => {
  it('the variant list left, the fields right, the ARIA tabs, the action buttons, switching by click', async () => {
    const { wrapper } = await openEditor()

    // The two panes: the variant list rides .ie-variants and precedes
    // the fields block (.ie-main) — the mock-up's left/right order.
    const list = wrapper.get('.ie-variants')
    const main = wrapper.get('.ie-main')
    expect(
      list.element.compareDocumentPosition(main.element) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()

    // The right pane's fields: the instruction name and the variant
    // name inputs, prefilled from the store row's facts.
    expect((instructionNameInput(wrapper).element as HTMLInputElement).value).toBe(
      payloadRow().title,
    )
    expect((variantNameInput(wrapper).element as HTMLInputElement).value).toBe('Main')

    // The Edit/Preview ARIA tabs: the tablist, two tabs, the selected
    // state, the two panels named by the tabs.
    const tabs = wrapper.findAll('[role="tab"]')
    expect(tabs.map((tab) => tab.text())).toEqual(['Edit', 'Preview'])
    expect(tabs[0]!.attributes('aria-selected')).toBe('true')
    expect(tabs[1]!.attributes('aria-selected')).toBe('false')
    const panels = wrapper.findAll('[role="tabpanel"]')
    expect(panels).toHaveLength(2)
    expect(panels[0]!.attributes('aria-labelledby')).toBe(tabs[0]!.attributes('id'))
    expect(panels[1]!.attributes('aria-labelledby')).toBe(tabs[1]!.attributes('id'))

    // The action row: Save / Cancel / History — and the save/close
    // pair is type="button" (the native submit path is gone: the async
    // save and the guarded close need it, D-296 readings 1/4).
    const history = wrapper.findAll('button').find((button) => button.text() === 'History')
    expect(history?.attributes('type')).toBe('button')
    const cancel = buttonByValue(wrapper, 'cancel')
    const save = buttonByValue(wrapper, 'save')
    expect(cancel?.attributes('type')).toBe('button')
    expect(save?.attributes('type')).toBe('button')
    expect((cancel?.element as HTMLButtonElement | undefined)?.disabled).toBe(false)
    expect((save?.element as HTMLButtonElement | undefined)?.disabled).toBe(false)

    // Switching by click: the alternative row takes the selection, the
    // drafts re-key to its stored facts (the R5 id state; the fetched
    // body lands in the field).
    const alternative = variantsOf(useLibraryStore(), payloadRow().id)[1]!
    await rowButtons(wrapper)[1]!.trigger('click')
    await flushPromises()
    expect(pressedIndex(wrapper)).toBe(1)
    expect((variantNameInput(wrapper).element as HTMLInputElement).value).toBe(alternative.name)
  })
})

/** The picked instruction's id for the current world (the first row
 * the openEditor default picks). */
function payloadRow(): LibraryInstructionRow {
  const store = useLibraryStore()
  const row = store.rows.find((item): item is LibraryInstructionRow => item.kind === 'instruction')
  if (row === undefined) throw new Error('world has no instruction row')
  return row
}

describe('InstructionEditorDialog — the save flow (T-192, D-296 reading 1)', () => {
  it('Save sends the dirty fields and closes with "save" — the stored bytes and the tree agree', async () => {
    const { wrapper, store, row, dialog } = await openEditor()

    await instructionNameInput(wrapper).setValue('Renamed by save')
    await wrapper.get('textarea').setValue('Saved body line.\nSecond line.')
    await buttonByValue(wrapper, 'save')!.trigger('click')
    // The flow settles when the WINDOW resolves — a stored-fact
    // predicate can pass mid-flow (the title fold lands before the
    // variant command, the re-key and the close).
    await settleUntil(() => dialog.result !== null)

    // The stored bytes: the rename stored (trimmed), the text stored,
    // and the CRLF pasted into the field folds to LF (§6.9's save
    // clause — the backend's own normalization).
    const stored = storedInstruction(row.id)
    expect(stored.title).toBe('Renamed by save')
    const mainStored = stored.variants.find((variant) => variant.id === row.variants[0]!.id)
    expect(mainStored?.content).toBe('Saved body line.\nSecond line.')

    // The tree folded: the store row carries the rename.
    expect(storeInstruction(store, row.id).title).toBe('Renamed by save')

    // The window closed with the typed result.
    expect(dialog.result).toBe('save')
  })

  it('a CRLF paste saves folded and the send carries the fold — the stored truth is LF', async () => {
    const { wrapper, row, dialog } = await openEditor()
    const alternative = row.variants[1]!
    await rowButtons(wrapper)[1]!.trigger('click')
    await flushPromises()

    await wrapper.get('textarea').setValue('First\r\nSecond\r\n')
    await buttonByValue(wrapper, 'save')!.trigger('click')
    await settleUntil(() => dialog.result !== null)
    const stored = storedInstruction(row.id).variants.find(
      (variant) => variant.id === alternative.id,
    )
    expect(stored?.content).toBe('First\nSecond\n')
    expect(dialog.result).toBe('save')
  })

  it('a clean Save closes immediately — no command, no guard', async () => {
    const { wrapper, store, row, dialog } = await openEditor()
    const updateSpy = vi.spyOn(store, 'updateInstruction')
    const variantSpy = vi.spyOn(store, 'updateVariant')

    await buttonByValue(wrapper, 'save')!.trigger('click')
    await flushPromises()

    expect(updateSpy).not.toHaveBeenCalled()
    expect(variantSpy).not.toHaveBeenCalled()
    expect(dialog.result).toBe('save')
    expect(storedInstruction(row.id).title).toBe(row.title)
  })

  it('the custom save sends assignment_set_custom — the text lands in the assignment itself, no variant (T-188)', async () => {
    // MAIN-007's custom save went live (D-355 reading 2): the dirty
    // text draft rides assignment_set_custom in replace mode — the
    // wire stores the text in the assignment (no variant reference,
    // §6.2) and the fold lands the cell's replace label; the two
    // library commands must never fire from the custom mode.
    const pid = mockState().projects[0]!.id
    const { wrapper, store, row, dialog } = await openEditor(undefined, {
      projectId: pid,
      mode: 'custom',
      projectName: 'quotameter',
    })
    const updateSpy = vi.spyOn(store, 'updateInstruction')
    const variantSpy = vi.spyOn(store, 'updateVariant')
    const real = ipc.commands.assignmentSetCustom.bind(ipc.commands)
    let wireSettled = false
    const wireSpy = vi
      .spyOn(ipc.commands, 'assignmentSetCustom')
      .mockImplementation(async (projectId, instructionId, content, mode, options) => {
        try {
          return await real(projectId, instructionId, content, mode, options)
        } finally {
          wireSettled = true
        }
      })

    await wrapper.get('textarea').setValue('The per-project text.')
    await buttonByValue(wrapper, 'save')!.trigger('click')
    await settleUntil(() => wireSettled && dialog.result !== null)

    expect(wireSpy).toHaveBeenCalledTimes(1)
    expect(wireSpy.mock.calls[0]?.slice(0, 4)).toEqual([
      pid,
      row.id,
      'The per-project text.',
      'replace',
    ])
    // The fold: the served label IS the stored truth — replace mode,
    // no variant reference (the §6.2 shape; variantId null).
    const folded = store.byId.get(row.id)
    if (folded === undefined || folded.kind !== 'instruction') throw new Error('row left')
    const label = folded.labels.find((candidate) => candidate.projectId === pid)
    expect(label).toMatchObject({ variantId: null, mode: 'replace' })
    expect(updateSpy).not.toHaveBeenCalled()
    expect(variantSpy).not.toHaveBeenCalled()
    expect(dialog.result).toBe('save')
  })

  it('an untyped custom save sends nothing — the dirty gate keeps a stored text intact (D-355 reading 2)', async () => {
    // The store serves no custom text (no prefill): an untyped draft
    // IS the stored text's silence, not an erasure — the save closes
    // with 'save' and touches no wire (an existing cell's stored text
    // survives the open-and-close).
    const { wrapper, dialog } = await openEditor(undefined, {
      projectId: mockState().projects[0]!.id,
      mode: 'custom',
      projectName: 'quotameter',
      customText: 'Stored per-project text.',
    })
    const wireSpy = vi.spyOn(ipc.commands, 'assignmentSetCustom')

    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe(
      'Stored per-project text.',
    )
    await buttonByValue(wrapper, 'save')!.trigger('click')
    await flushPromises()

    expect(wireSpy).not.toHaveBeenCalled()
    expect(dialog.result).toBe('save')
  })

  it('the custom mode mounts the text field and the MAIN-034 pair — no instruction-mode panes (MAIN-007, D-355 reading 1, T-357)', async () => {
    // The DOM says what the spec says: one textarea, the MAIN-034
    // radio pair (T-357's — the replace/extend pair is the custom
    // mode's own), no name fields, no variant list — pinned without
    // the stylesheet (the panes are v-if, not CSS-hidden).
    const { wrapper } = await openEditor(undefined, {
      projectId: mockState().projects[0]!.id,
      mode: 'custom',
      projectName: 'quotameter',
    })
    expect(wrapper.findAll('textarea')).toHaveLength(1)
    expect(wrapper.findAll('input[type="text"]')).toHaveLength(0)
    expect(wrapper.findAll('input[type="radio"]')).toHaveLength(2)
    expect(wrapper.findAll('.ie-variant-item')).toHaveLength(0)
  })

  it('a refused custom save surfaces in the error region and keeps the window open (DB-016 rides the custom text)', async () => {
    // The reserved-marker rule bounds the custom text too (§7.10's
    // custom arm; the mock's customTextRejection). The envelope names
    // the `custom_text` field — unfielded at refusalToFieldError
    // (D-296 reading 3) — so BaseModal's error region shows it and the
    // window stays open with the draft intact.
    const { wrapper, dialog } = await openEditor(undefined, {
      projectId: mockState().projects[0]!.id,
      mode: 'custom',
      projectName: 'quotameter',
    })
    // The marker rides its OWN line (DB-016's line-equal rule).
    await wrapper.get('textarea').setValue('First line.\n<!-- EUNOMIASYNC:BEGIN -->')
    await buttonByValue(wrapper, 'save')!.trigger('click')
    await settleUntil(() => wrapper.find('.modal-error').exists())

    expect(dialog.result).toBeNull()
    expect(wrapper.find('.modal-error').text()).toContain('E_CONTENT_RESERVED')
    // The draft survives the refusal — the user's fix-in-motion text.
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe(
      'First line.\n<!-- EUNOMIASYNC:BEGIN -->',
    )
  })

  it('a custom payload without projectId is a mount-time wiring throw (the earliest observable moment)', async () => {
    // The save target rides the payload (T-188): a custom opening
    // without it is the cell's own id-pair guard class — loud at the
    // mount, never a silent mis-addressed save.
    const store = useLibraryStore()
    await store.load()
    const mounted = store.rows.find(
      (candidate): candidate is LibraryInstructionRow => candidate.kind === 'instruction',
    )
    if (mounted === undefined) throw new Error('world has no instruction row')
    const dialog = useDialog<
      AppDialogs['library.editor']['payload'],
      AppDialogs['library.editor']['result']
    >()
    dialog.show({ instructionId: mounted.id, mode: 'custom' })
    expect(() =>
      mount(InstructionEditorDialog, {
        attachTo: document.body,
        global: { plugins: [i18n] },
        props: { dialog },
      }),
    ).toThrow('the custom mode carries no projectId')
  })

  it('Enter in a one-line text field saves (LIB-002); the textarea keeps its newlines', async () => {
    const { wrapper, row, dialog } = await openEditor()
    await instructionNameInput(wrapper).setValue('Saved by Enter')
    await instructionNameInput(wrapper).trigger('keydown', { key: 'Enter' })
    await settleUntil(() => dialog.result !== null)
    expect(storedInstruction(row.id).title).toBe('Saved by Enter')
    expect(dialog.result).toBe('save')
  })
})

describe('InstructionEditorDialog — the typed refusals at their fields (D-296 reading 3)', () => {
  it('E_CONTENT_RESERVED lands at the text field — the window stays open, nothing stored', async () => {
    const { wrapper, row, dialog } = await openEditor()
    const main = row.variants[0]!
    const before = storedInstruction(row.id).variants.find(
      (variant) => variant.id === main.id,
    )?.content

    // A reserved marker typed into the field: the live marking shows
    // the DB-016 message (with the built-form line number) even before
    // the save. Then the save runs FROM THE PREVIEW TAB — the field
    // paragraph is hidden there, so a refusal mapped only to the field
    // would be invisible; the mapped refusal brings the Edit panel
    // back, which is the save-driven observable (false before the
    // click — the live predicate alone cannot prove the refusal).
    await wrapper.get('textarea').setValue('Be brief.\n<!-- EUNOMIASYNC:END -->')
    expect(textFieldError(wrapper)).toContain('reserved marker line (2)')
    await wrapper.findAll('[role="tab"]')[1]!.trigger('click')
    await flushPromises()
    expect(wrapper.findAll('[role="tab"]')[0]!.attributes('aria-selected')).toBe('false')
    expect(textFieldError(wrapper)).toBeUndefined()

    await buttonByValue(wrapper, 'save')!.trigger('click')
    await settleUntil(
      () => wrapper.findAll('[role="tab"]')[0]!.attributes('aria-selected') === 'true',
    )
    expect(textFieldError(wrapper)).toContain('reserved marker line (2)')
    expect(wrapper.find('.modal-error').exists()).toBe(false)
    expect(dialog.result).toBeNull()
    const after = storedInstruction(row.id).variants.find(
      (variant) => variant.id === main.id,
    )?.content
    expect(after).toBe(before)
  })

  it('a drifted NOCASE twin refuses the variant save at the variant-name field', async () => {
    // The drift: a sibling created behind the rendered list (through
    // the raw command — the store tree never folded it), so the live
    // duplicate check cannot see it and the send happens. The
    // backend's own uniqueness arm refuses; the envelope's field
    // vocabulary maps it to the variant-name field.
    const { wrapper, row, dialog } = await openEditor()
    await ipc.commands.variantCreate(row.id, 'fresh name', 'empty')
    await flushPromises()

    await variantNameInput(wrapper).setValue('Fresh Name')
    await buttonByValue(wrapper, 'save')!.trigger('click')
    await settleUntil(() => variantNameInvalid(wrapper))

    expect(fieldErrorAt(wrapper, 'Variant name')).toContain('must be unique within the instruction')
    expect(dialog.result).toBeNull()
    // Nothing stored: the drifted send never landed.
    const stored = storedInstruction(row.id).variants.find(
      (variant) => variant.name === 'Fresh Name',
    )
    expect(stored).toBeUndefined()

    // An edit clears the mapped refusal — it described a send; the
    // user editing the form is the fix in motion (round-1 P3-5).
    await instructionNameInput(wrapper).setValue(row.title + ' ')
    await flushPromises()
    expect(fieldErrorAt(wrapper, 'Variant name')).toBeUndefined()
  })

  it('an instruction-name drift refuses at the instruction field and STOPS the sequence', async () => {
    // Two dirty fields, the first refused: the variant command must
    // not run (D-296 reading 1's stop-at-the-first-refusal — the user
    // fixes and saves again; nothing lands partly).
    const { wrapper, row, dialog } = await openEditor()
    await ipc.commands.instructionCreate('renamed by save', 'seed text', null)
    await flushPromises()

    await instructionNameInput(wrapper).setValue('Renamed by Save')
    const main = row.variants[0]!
    await wrapper.get('textarea').setValue('A body that would have saved.')
    await buttonByValue(wrapper, 'save')!.trigger('click')
    await settleUntil(() => instructionNameInvalid(wrapper))

    expect(fieldErrorAt(wrapper, 'Instruction name')).toContain('unique among the visible')
    expect(dialog.result).toBeNull()
    // The sequence stopped: the variant text was never sent.
    const after = storedInstruction(row.id).variants.find(
      (variant) => variant.id === main.id,
    )?.content
    expect(after).not.toBe('A body that would have saved.')
    // And the refused half did not fold either.
    expect(storedInstruction(row.id).title).toBe(row.title)
  })

  it('the succeeded half re-keys to the stored truth while the refused half stands', async () => {
    // The two-stage save: the rename lands (the command trims and
    // stores), the variant name meets the drifted twin — the window
    // stays open, the name field now shows the STORED (trimmed)
    // title, and the refusal sits at the variant field.
    const { wrapper, row, dialog } = await openEditor()
    await ipc.commands.variantCreate(row.id, 'twin name', 'empty')
    await flushPromises()

    await instructionNameInput(wrapper).setValue('  Padded rename  ')
    await variantNameInput(wrapper).setValue('Twin Name')
    await buttonByValue(wrapper, 'save')!.trigger('click')
    await settleUntil(() => variantNameInvalid(wrapper))

    expect((instructionNameInput(wrapper).element as HTMLInputElement).value).toBe('Padded rename')
    expect(fieldErrorAt(wrapper, 'Variant name')).toBeDefined()
    expect(dialog.result).toBeNull()
    expect(storedInstruction(row.id).title).toBe('Padded rename')
  })
})

/** The text field's aria-invalid state (any cause: the live verdict or
 * the mapped refusal). */
function textAreaInvalid(wrapper: VueWrapper): boolean {
  return wrapper.get('textarea').attributes('aria-invalid') === 'true'
}

/** The variant-name input's aria-invalid state. */
function variantNameInvalid(wrapper: VueWrapper): boolean {
  return variantNameInput(wrapper).attributes('aria-invalid') === 'true'
}

/** The instruction-name input's aria-invalid state. */
function instructionNameInvalid(wrapper: VueWrapper): boolean {
  return instructionNameInput(wrapper).attributes('aria-invalid') === 'true'
}

/** The text field's error paragraph (VariantTextField's own slot, not
 * an .ie-field block): the visible .ps-error inside the VISIBLE
 * panel — a hidden Edit panel hides the paragraph whatever its own
 * attributes say, and that is exactly what the user sees. */
function textFieldError(wrapper: VueWrapper): string | undefined {
  for (const panel of wrapper.findAll('.ie-panel')) {
    if (panel.attributes('hidden') !== undefined) continue
    const paragraph = panel.find('p.ps-error:not([hidden])')
    if (paragraph.exists()) return paragraph.text()
  }
  return undefined
}

/** The store's mapped instruction row by id (the fold's landing). */
function storeInstruction(store: ReturnType<typeof useLibraryStore>, id: string) {
  const row = store.byId.get(id)
  if (row === undefined || row.kind !== 'instruction') throw new Error('row left the tree')
  return row
}

/** The field error paragraph's text by the field's label, or undefined
 * while it renders nothing. */
function fieldErrorAt(wrapper: VueWrapper, label: string): string | undefined {
  const fields = wrapper.findAll('.ie-field')
  const field = fields.find((node) => node.find('label').text() === label)
  if (field === undefined) return undefined
  const paragraph = field.find('p.ps-error')
  if (!paragraph.exists() || paragraph.attributes('hidden') !== undefined) return undefined
  return paragraph.text()
}

describe('InstructionEditorDialog — the live inline verdicts (LIB-002)', () => {
  it('a duplicate instruction name marks the field live — and clears when fixed', async () => {
    const { wrapper, store } = await openEditor()
    const edited = payloadRow()
    const sibling = store.rows.find(
      (item): item is LibraryInstructionRow => item.kind === 'instruction' && item.id !== edited.id,
    )
    if (sibling === undefined) throw new Error('world has one instruction row only')

    // The NOCASE twin of a visible instruction: the live verdict fires
    // with NO save at all.
    await instructionNameInput(wrapper).setValue(sibling!.title.toUpperCase())
    expect(instructionNameInvalid(wrapper)).toBe(true)
    expect(fieldErrorAt(wrapper, 'Instruction name')).toContain('already carries this name')

    // Fixing the name clears the verdict.
    await instructionNameInput(wrapper).setValue('A fresh legal name')
    expect(instructionNameInvalid(wrapper)).toBe(false)
    expect(fieldErrorAt(wrapper, 'Instruction name')).toBeUndefined()
  })

  it('the reserved marker marks the text field live with the built-form line number', async () => {
    const { wrapper } = await openEditor()
    // The leading BOM and blank lines are the built form's leading
    // edge: the marker lands on line 1 — the same number the real
    // envelope carries.
    await wrapper.get('textarea').setValue('\u{FEFF}\n\n<!-- EUNOMIASYNC:BEGIN -->')
    expect(textAreaInvalid(wrapper)).toBe(true)
    expect(textFieldError(wrapper)).toContain('reserved marker line (1)')
  })

  it('the entity own names never collide with themselves — the exclusions hold at rest', async () => {
    // The uniqueness clauses exclude the edited entity (the backend's
    // exceptId shape): retyping the row's own title, or leaving the
    // selected variant's own name alone, must not mark the field.
    const { wrapper, row } = await openEditor()
    expect(fieldErrorAt(wrapper, 'Instruction name')).toBeUndefined()
    expect(instructionNameInvalid(wrapper)).toBe(false)
    expect(fieldErrorAt(wrapper, 'Variant name')).toBeUndefined()
    expect(variantNameInvalid(wrapper)).toBe(false)

    // Retyping the OWN names verbatim stays legal (the sibling
    // filters, not the names, do the work).
    await instructionNameInput(wrapper).setValue(row.title)
    expect(instructionNameInvalid(wrapper)).toBe(false)
    await variantNameInput(wrapper).setValue(row.variants[0]!.name)
    await flushPromises()
    expect(variantNameInvalid(wrapper)).toBe(false)
  })
})

describe('InstructionEditorDialog — closing with unsaved changes confirms (UI-003)', () => {
  it('a clean Cancel closes right away — no guard dialog', async () => {
    const { wrapper, dialog } = await openEditor()
    await buttonByValue(wrapper, 'cancel')!.trigger('click')
    await flushPromises()
    expect(dialog.result).toBe('cancel')
    expect(guardDialog(wrapper)).toBeUndefined()
  })

  it('a dirty Cancel opens the guard; Keep editing stays with the draft intact', async () => {
    const { wrapper, dialog } = await openEditor()
    await wrapper.get('textarea').setValue('Typed but unsaved.')

    await buttonByValue(wrapper, 'cancel')!.trigger('click')
    await flushPromises()
    const guard = guardDialog(wrapper)
    expect(guard).toBeDefined()
    expect(guard?.open).toBe(true)
    // Nothing resolved yet.
    expect(dialog.result).toBeNull()

    await guardButton(wrapper, 'keep')!.trigger('click')
    await flushPromises()
    // The editor stays open, the guard gone, the draft intact.
    expect(dialog.result).toBeNull()
    expect(guardDialog(wrapper)).toBeUndefined()
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe(
      'Typed but unsaved.',
    )
  })

  it('Discard closes the editor with the CANCEL result and saves nothing', async () => {
    const { wrapper, row, dialog } = await openEditor()
    const main = row.variants[0]!
    await wrapper.get('textarea').setValue('Typed but unsaved.')

    await buttonByValue(wrapper, 'cancel')!.trigger('click')
    await flushPromises()
    await guardButton(wrapper, 'discard')!.trigger('click')
    await flushPromises()

    // The origin's result — the user asked to cancel, not to close-by-Esc.
    expect(dialog.result).toBe('cancel')
    const after = storedInstruction(row.id).variants.find(
      (variant) => variant.id === main.id,
    )?.content
    expect(after).not.toBe('Typed but unsaved.')
  })

  it('Esc with a dirty draft opens the guard; the guard own Esc keeps the editor; Discard closes with "close"', async () => {
    const { wrapper, dialog } = await openEditor()
    await variantNameInput(wrapper).setValue('Typed name')

    // The editor's owned Esc flow (BaseModal's document-level
    // capture listener; real keydown events).
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    const guard = guardDialog(wrapper)
    expect(guard).toBeDefined()
    expect(guard?.open).toBe(true)

    // The guard's own Esc: BaseModal's topmost-dialog rule — the guard
    // closes itself, the editor stays.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    expect(guardDialog(wrapper)).toBeUndefined()
    expect(dialog.result).toBeNull()
    expect(dialog.open).toBe(true)

    // One more Esc re-opens the guard; Discard now closes the editor
    // with the ESC origin's result.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    await guardButton(wrapper, 'discard')!.trigger('click')
    await flushPromises()
    expect(dialog.result).toBe('close')
  })

  it('the CUSTOM mode confirms the unsaved close the same way (UI-003, the round-2 P3-1 mirror)', async () => {
    // The guard is mode-agnostic (D-296 reading 2: the sentence is the
    // editor's own) — this mirror pins it so a mode-conditional mutant
    // (beforeClose returning true for the custom mode) reddens: a
    // typed custom draft must never be silently discarded on Esc. The
    // Discard arm also pins reading 2's close side: no wire call — the
    // unsaved text never clobbers the stored cell.
    const pid = mockState().projects[0]!.id
    const { wrapper, dialog } = await openEditor(undefined, {
      projectId: pid,
      mode: 'custom',
      projectName: 'quotameter',
    })
    const wireSpy = vi.spyOn(ipc.commands, 'assignmentSetCustom')
    await wrapper.get('textarea').setValue('Typed but unsaved.')

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    const guard = guardDialog(wrapper)
    expect(guard).toBeDefined()
    expect(guard?.open).toBe(true)
    expect(dialog.result).toBeNull()

    // Keep editing: the editor stays, the draft intact.
    await guardButton(wrapper, 'keep')!.trigger('click')
    await flushPromises()
    expect(dialog.result).toBeNull()
    expect(guardDialog(wrapper)).toBeUndefined()
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe(
      'Typed but unsaved.',
    )

    // Discard (the re-opened guard): the close lands, nothing sent.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    await guardButton(wrapper, 'discard')!.trigger('click')
    await flushPromises()
    expect(dialog.result).toBe('close')
    expect(wireSpy).not.toHaveBeenCalled()
  })

  it('a successful save never asks — the drafts re-keyed, the window closes clean', async () => {
    const { wrapper, row, dialog } = await openEditor()
    await wrapper.get('textarea').setValue('Saved, not unsaved.')
    await buttonByValue(wrapper, 'save')!.trigger('click')
    await settleUntil(() => dialog.result !== null)
    const stored = storedInstruction(row.id).variants.find(
      (variant) => variant.id === row.variants[0]!.id,
    )
    expect(stored?.content).toBe('Saved, not unsaved.')
    expect(dialog.result).toBe('save')
    expect(guardDialog(wrapper)).toBeUndefined()
  })
})

describe('InstructionEditorDialog — the variant switch with unsaved changes confirms (T-420, D-372)', () => {
  /** The rows' delete icon buttons in display order (the Delete-flow
   * describe's local helper, copied). */
  const deleteButtons = (wrapper: VueWrapper) =>
    wrapper.findAll('.ie-variant-row .cell-icon--delete')

  /** The delete confirmation's verdict button (delete/cancel). */
  const confirmButton = (wrapper: VueWrapper, value: string) =>
    wrapper
      .findAll('dialog')
      .find((dialog) => dialog.element.querySelector('h2')?.textContent === 'Delete variant')
      ?.findAll('button')
      .find((button) => button.attributes('value') === value)

  it('a row click against a dirty draft asks — the guard opens and nothing has moved yet', async () => {
    const { wrapper, dialog } = await openEditor()
    await wrapper.get('textarea').setValue('Typed but unsaved.')

    await rowButtons(wrapper)[1]!.trigger('click')
    await flushPromises()

    const guard = guardDialog(wrapper)
    expect(guard).toBeDefined()
    expect(guard?.open).toBe(true)
    // The editor stays open, the selection has not moved, the draft
    // still stands — nothing re-keyed before the verdict.
    expect(dialog.open).toBe(true)
    expect(dialog.result).toBeNull()
    expect(pressedIndex(wrapper)).toBe(0)
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe(
      'Typed but unsaved.',
    )
  })

  it('Discard lands the captured switch — the drafts re-key to the new variant, nothing is sent', async () => {
    const { wrapper, store, row, dialog } = await openEditor()
    const alternative = row.variants[1]!
    const expected = storedInstruction(row.id).variants.find(
      (variant) => variant.id === alternative.id,
    )
    // A switch is not a save: neither write action may run on Discard.
    const variantSpy = vi.spyOn(store, 'updateVariant')
    const instructionSpy = vi.spyOn(store, 'updateInstruction')
    await wrapper.get('textarea').setValue('Typed but unsaved.')

    await rowButtons(wrapper)[1]!.trigger('click')
    await flushPromises()
    await guardButton(wrapper, 'discard')!.trigger('click')
    // The switch AND its variant_get re-fetch must both have landed.
    await settleUntil(
      () => (wrapper.get('textarea').element as HTMLTextAreaElement).value === expected?.content,
    )

    // The pressed row is the alternative — by id; the drafts re-keyed
    // (the name rides the row, the text the fetched stored truth).
    expect(pressedIndex(wrapper)).toBe(1)
    expect((variantNameInput(wrapper).element as HTMLInputElement).value).toBe(alternative.name)
    expect(variantSpy).not.toHaveBeenCalled()
    expect(instructionSpy).not.toHaveBeenCalled()
    // The editor stays open — a switch is not a close.
    expect(dialog.open).toBe(true)
    expect(dialog.result).toBeNull()
  })

  it('Keep editing stays — the selection, the dirty draft and the focus on the text field', async () => {
    const { wrapper, dialog } = await openEditor()
    await wrapper.get('textarea').setValue('Typed but unsaved.')

    await rowButtons(wrapper)[1]!.trigger('click')
    await flushPromises()
    await guardButton(wrapper, 'keep')!.trigger('click')
    await flushPromises()

    expect(guardDialog(wrapper)).toBeUndefined()
    expect(dialog.open).toBe(true)
    expect(dialog.result).toBeNull()
    expect(pressedIndex(wrapper)).toBe(0)
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe(
      'Typed but unsaved.',
    )
    // The focus lands on the text field — after the guard's own
    // restore (which returns to the opener), so the next keystroke
    // edits the draft the user kept.
    expect(document.activeElement).toBe(wrapper.get('textarea').element)
  })

  it('Keep over a Preview-held draft brings the Edit panel back — the focus lands on the field', async () => {
    const { wrapper, dialog } = await openEditor()
    await wrapper.get('textarea').setValue('Typed but unsaved.')
    // The user previewed: the Edit panel is hidden (display:none) — a
    // focus promise into it would be no focus at all.
    await wrapper.findAll('[role="tab"]')[1]!.trigger('click')
    await flushPromises()

    await rowButtons(wrapper)[1]!.trigger('click')
    await flushPromises()
    // The dirty switch still asks over Preview — the list is visible
    // and the intent does not read the tabs.
    const guard = guardDialog(wrapper)
    expect(guard).toBeDefined()
    expect(guard?.open).toBe(true)
    await guardButton(wrapper, 'keep')!.trigger('click')
    await flushPromises()

    expect(guardDialog(wrapper)).toBeUndefined()
    expect(dialog.result).toBeNull()
    expect(pressedIndex(wrapper)).toBe(0)
    // The Edit panel is back (the tab announces it) and the field
    // holds the focus — the seam's both halves.
    expect(wrapper.findAll('[role="tab"]')[0]!.attributes('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(wrapper.get('textarea').element)
  })

  it('a CLEAN row click never asks — the selection moves and the drafts re-key', async () => {
    const { wrapper, row, dialog } = await openEditor()
    const alternative = row.variants[1]!
    const expected = storedInstruction(row.id).variants.find(
      (variant) => variant.id === alternative.id,
    )

    await rowButtons(wrapper)[1]!.trigger('click')
    await settleUntil(
      () => (wrapper.get('textarea').element as HTMLTextAreaElement).value === expected?.content,
    )

    expect(guardDialog(wrapper)).toBeUndefined()
    expect(pressedIndex(wrapper)).toBe(1)
    expect(dialog.result).toBeNull()
  })

  it('a dirty click on the ALREADY-selected row asks nothing — nothing re-keys, nothing can be lost', async () => {
    const { wrapper, dialog } = await openEditor()
    await wrapper.get('textarea').setValue('Typed but unsaved.')

    await rowButtons(wrapper)[0]!.trigger('click')
    await flushPromises()

    // The selected row re-keys nothing (no watch fires) — an ask here
    // would make a Discard promise what a same-id switch cannot
    // deliver (D-372 reading 1).
    expect(guardDialog(wrapper)).toBeUndefined()
    expect(dialog.result).toBeNull()
    expect(pressedIndex(wrapper)).toBe(0)
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe(
      'Typed but unsaved.',
    )
  })

  it('a dirty TITLE alone asks, and the title draft survives the Discarded switch (the whole-draft verdict)', async () => {
    const { wrapper, row, dialog } = await openEditor()
    const alternative = row.variants[1]!
    const expected = storedInstruction(row.id).variants.find(
      (variant) => variant.id === alternative.id,
    )
    // The instruction-name draft is dirty — no variant field is. The
    // guard reads the composable's whole-draft verdict, the same one
    // the close guard reads (D-372 reading 2), not a per-field fork.
    await instructionNameInput(wrapper).setValue('Typed title draft.')

    await rowButtons(wrapper)[1]!.trigger('click')
    await flushPromises()
    const guard = guardDialog(wrapper)
    expect(guard).toBeDefined()
    await guardButton(wrapper, 'discard')!.trigger('click')
    await settleUntil(
      () => (wrapper.get('textarea').element as HTMLTextAreaElement).value === expected?.content,
    )

    // The switch landed, and the title draft SURVIVED it — a variant
    // switch re-keys the variant fields, not the title; the field
    // still shows the typed draft, and the window still reads dirty.
    expect(pressedIndex(wrapper)).toBe(1)
    expect((instructionNameInput(wrapper).element as HTMLInputElement).value).toBe(
      'Typed title draft.',
    )
    // The next close asks over the surviving draft again.
    await buttonByValue(wrapper, 'cancel')!.trigger('click')
    await flushPromises()
    expect(guardDialog(wrapper)).toBeDefined()
    expect(dialog.result).toBeNull()
  })

  it('the ADD with a dirty draft never asks — the created variant is the deliberate selection', async () => {
    const { wrapper, store, row } = await openEditor()
    await wrapper.get('textarea').setValue('Typed but unsaved.')

    await wrapper.findAll('.ie-add-row button')[1]!.trigger('click')
    await settleUntil(() => variantsOf(store, row.id).length === 3)

    expect(guardDialog(wrapper)).toBeUndefined()
    expect(variantsOf(store, row.id)[2]!.name).toBe('Variant 2')
    expect(pressedIndex(wrapper)).toBe(2)
  })

  it('deleting the SELECTED variant with a dirty draft never asks the unsaved guard — the surviving main takes the selection', async () => {
    const { wrapper, store, row } = await openEditor()
    await rowButtons(wrapper)[1]!.trigger('click') // the clean switch to the deletable row
    await flushPromises()
    await wrapper.get('textarea').setValue('Typed but unsaved.')

    // The real user path: the click lands on a FOCUSED delete button —
    // the button the fold unmounts.
    const deleteButton = deleteButtons(wrapper)[1]!
    ;(deleteButton.element as HTMLButtonElement).focus()
    await deleteButton.trigger('click')
    await flushPromises()
    // The deletion has its OWN confirmation (UI-010) — the unsaved
    // guard must not join it.
    expect(guardDialog(wrapper)).toBeUndefined()
    await confirmButton(wrapper, 'delete')!.trigger('click')
    await settleUntil(() => variantsOf(store, row.id).length === 1)

    // The surviving main takes the selection — the programmatic
    // switch, unguarded; the deleted variant's draft died with it.
    expect(guardDialog(wrapper)).toBeUndefined()
    expect(pressedIndex(wrapper)).toBe(0)
  })

  it('make-main with a dirty draft never asks — the selection stays on the promoted variant', async () => {
    const { wrapper, store, row } = await openEditor()
    await rowButtons(wrapper)[1]!.trigger('click') // the clean switch to the promotable row
    await flushPromises()
    await wrapper.get('textarea').setValue('Typed but unsaved.')

    await stars(wrapper)[1]!.trigger('click')
    await settleUntil(() => variantsOf(store, row.id)[1]!.isMain === true)

    expect(guardDialog(wrapper)).toBeUndefined()
    // The selection stayed on the promoted variant (id-keyed); the
    // promoted row moved to the display's top (LIB-002), the dirty
    // draft still stands.
    expect(pressedIndex(wrapper)).toBe(0)
    expect(rowButtons(wrapper)[0]!.text()).toContain('Variant 1')
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe(
      'Typed but unsaved.',
    )
  })

  it('a row click during an in-flight save is blocked — the intent gate over the resting display (rule 7)', async () => {
    const { wrapper, store, row, dialog } = await openEditor()
    let release!: (outcome: { ok: true }) => void
    const gate = new Promise<{ ok: true }>((resolve) => {
      release = resolve
    })
    vi.spyOn(store, 'updateVariant').mockImplementationOnce(() => gate)

    await wrapper.get('textarea').setValue('In-flight body.')
    await buttonByValue(wrapper, 'save')!.trigger('click')
    await flushPromises()

    // The display half: the row button rests — announced (the T-507/
    // D-447 idiom: no native disable, focusability survives). The
    // intent-level gate is the enforced half: no switch, no ask, the
    // drafts stand under the write (the dialog's onSelect guard).
    expect(rowButtons(wrapper)[1]!.attributes('aria-disabled')).toBe('true')
    expect(rowButtons(wrapper)[1]!.attributes('disabled')).toBeUndefined()
    wrapper.findComponent(EditorVariantList).vm.$emit('select', row.variants[1]!.id)
    await flushPromises()
    expect(guardDialog(wrapper)).toBeUndefined()
    expect(pressedIndex(wrapper)).toBe(0)
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('In-flight body.')

    release({ ok: true })
    await settleUntil(() => dialog.result !== null)
    expect(dialog.result).toBe('save')
  })

  it('a switch-guard Keep does not poison the next close — the close Discard closes, it never switches', async () => {
    const { wrapper, dialog } = await openEditor()
    await wrapper.get('textarea').setValue('Typed but unsaved.')
    await rowButtons(wrapper)[1]!.trigger('click')
    await flushPromises()
    await guardButton(wrapper, 'keep')!.trigger('click')
    await flushPromises()

    // The next dirty close — the CANCEL path: the guard re-opens over
    // the close flow, whose verdict must not see the abandoned switch
    // target.
    await buttonByValue(wrapper, 'cancel')!.trigger('click')
    await flushPromises()
    expect(guardDialog(wrapper)).toBeDefined()
    await guardButton(wrapper, 'discard')!.trigger('click')
    await flushPromises()

    // Discard closed the editor with the cancel result — a hijacked
    // verdict would have landed the abandoned switch instead, and the
    // editor would still be open.
    expect(dialog.result).toBe('cancel')
    expect(dialog.open).toBe(false)
  })
})

describe('InstructionEditorDialog — the save region in flight (rule 7)', () => {
  it('a save in flight rests the editable surface and holds Esc — then completes', async () => {
    const { wrapper, store, row, dialog } = await openEditor()
    // The gate: the variant command parks until the test releases it —
    // the store seam CAN hold the window open honestly (the record's
    // earlier excuse was wrong; round-1 review P3-2).
    let release!: (outcome: Awaited<ReturnType<typeof store.updateVariant>>) => void
    const gate = new Promise<Awaited<ReturnType<typeof store.updateVariant>>>((resolve) => {
      release = resolve
    })
    const updateSpy = vi.spyOn(store, 'updateVariant').mockImplementationOnce(() => gate)

    await wrapper.get('textarea').setValue('In-flight body.')

    await buttonByValue(wrapper, 'save')!.trigger('click')
    await flushPromises()

    // The region rests: both action buttons and the editable surface —
    // the variant list's controls included (the row select and the
    // delete icon; T-194 wired the latter's intent, the same region).
    // SINCE T-507/D-447 the rest is the ANNOUNCED state, never the
    // native disable: every `disabled` property stays FALSE — the
    // focusability fact per HTML — while `aria-disabled` announces the
    // state, the dim classes render it, and the text freeze is
    // `readonly` (the Enter-save path keeps the focus in the field; a
    // disabled input would drop it to body).
    const saveEl = buttonByValue(wrapper, 'save')!.element as HTMLButtonElement
    const cancelEl = buttonByValue(wrapper, 'cancel')!.element as HTMLButtonElement
    expect(saveEl.disabled).toBe(false)
    expect(cancelEl.disabled).toBe(false)
    expect(saveEl.getAttribute('aria-disabled')).toBe('true')
    expect(cancelEl.getAttribute('aria-disabled')).toBe('true')
    expect(saveEl.classList.contains('btn-resting')).toBe(true)
    expect(cancelEl.classList.contains('btn-resting')).toBe(true)
    const textarea = wrapper.get('textarea').element as HTMLTextAreaElement
    expect(textarea.disabled).toBe(false)
    expect(textarea.readOnly).toBe(true)
    expect(textarea.getAttribute('aria-disabled')).toBe('true')
    const rowSelect = rowButtons(wrapper)[1]!
    expect(rowSelect.attributes('disabled')).toBeUndefined()
    expect(rowSelect.attributes('aria-disabled')).toBe('true')
    // The DELETABLE row's delete icon rests too — the main's is
    // disabled anyway (LIB-024, the structural native); only the
    // alternative's pin bites. The star and the Add pair carry the
    // dim class on the same announced rest.
    const deleteIcons = wrapper.findAll('.ie-variant-row .cell-icon--delete')
    expect((deleteIcons[1]!.element as HTMLButtonElement).disabled).toBe(false)
    expect(deleteIcons[1]!.attributes('aria-disabled')).toBe('true')
    expect(deleteIcons[1]!.classes('cell-icon-resting')).toBe(true)
    const starIcons = wrapper.findAll('.ie-variant-row .cell-icon--main')
    expect(starIcons[1]!.classes('cell-icon-resting')).toBe(true)
    for (const add of wrapper.findAll('.ie-add-row button')) {
      expect((add.element as HTMLButtonElement).disabled).toBe(false)
      expect(add.attributes('aria-disabled')).toBe('true')
      expect(add.classes('btn-resting')).toBe(true)
    }
    // The EditorFields freeze: the focused name inputs keep
    // focusability (readonly, announced — T-507/D-447 reading 2; the
    // Enter-save path makes the native disable a live focus loss).
    for (const field of wrapper.findAll('.ie-fields input')) {
      expect((field.element as HTMLInputElement).disabled).toBe(false)
      expect((field.element as HTMLInputElement).readOnly).toBe(true)
      expect(field.attributes('aria-disabled')).toBe('true')
    }

    // The guards are the block the announcement cannot carry (the
    // T-433 layer split): forced activations on every resting hand
    // land nothing — no second write, no add, no delete ask, no
    // close, no re-order.
    const createSpy = vi.spyOn(store, 'createVariant')
    buttonByValue(wrapper, 'save')!.trigger('click')
    buttonByValue(wrapper, 'cancel')!.trigger('click')
    await flushPromises()
    for (const add of wrapper.findAll('.ie-add-row button')) {
      ;(add.element as HTMLButtonElement).click()
    }
    starIcons[1]!.trigger('click')
    deleteIcons[1]!.trigger('click')
    await flushPromises()
    expect(updateSpy).toHaveBeenCalledTimes(1)
    expect(createSpy).toHaveBeenCalledTimes(0)
    expect(
      wrapper
        .findAll('dialog')
        .some((dialog) => dialog.element.querySelector('h2')?.textContent === 'Delete variant'),
    ).toBe(false)
    expect(dialog.open).toBe(true)
    expect(dialog.result).toBeNull()

    // Esc during the flight: held — the window neither closes nor
    // opens the guard.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    expect(dialog.result).toBeNull()
    expect(guardDialog(wrapper)).toBeUndefined()
    expect(dialog.open).toBe(true)

    // The release REFUSES (the write's refusal keeps the window open):
    // the settle pin — the rest LIFTS with the window standing (the
    // announcement and the dim classes go, the property stays false,
    // the freeze lifts). The close-on-success oracle lives in the
    // History flow's test; this test owns the rest's lifecycle.
    release({ ok: false, error: mockAppError('E_DB_LOCKED', 'errors.db_locked') })
    await settleUntil(() => wrapper.find('.modal-error').exists())
    expect(dialog.open).toBe(true)
    expect(dialog.result).toBeNull()
    const saveSettled = buttonByValue(wrapper, 'save')!.element as HTMLButtonElement
    const cancelSettled = buttonByValue(wrapper, 'cancel')!.element as HTMLButtonElement
    expect(saveSettled.disabled).toBe(false)
    expect(cancelSettled.disabled).toBe(false)
    expect(saveSettled.getAttribute('aria-disabled')).toBeNull()
    expect(cancelSettled.getAttribute('aria-disabled')).toBeNull()
    expect(saveSettled.classList.contains('btn-resting')).toBe(false)
    expect(cancelSettled.classList.contains('btn-resting')).toBe(false)
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).readOnly).toBe(false)
    void row
  })
})

describe('InstructionEditorDialog — the close paths around the guard (round-1 P3-3)', () => {
  it('a CLEAN Esc closes right away with "close" — no guard dialog', async () => {
    const { wrapper, dialog } = await openEditor()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await settleUntil(() => dialog.result !== null)
    expect(dialog.result).toBe('close')
    expect(guardDialog(wrapper)).toBeUndefined()
  })

  it('an unfielded refusal takes the error region — a soft-deleted variant saves nothing', async () => {
    // The stale-id drift: the selected alternative soft-deleted behind
    // the window (through the raw command — the tree still serves it).
    // variant_update refuses naming `id` — no editor field — so the
    // envelope surfaces in BaseModal's region (UI-011), not at a field.
    const { wrapper, row, dialog } = await openEditor()
    const alternative = row.variants[1]!
    await rowButtons(wrapper)[1]!.trigger('click')
    await flushPromises()
    await ipc.commands.variantDelete(alternative.id, null)
    await flushPromises()

    await wrapper.get('textarea').setValue('A body for a deleted variant.')
    await buttonByValue(wrapper, 'save')!.trigger('click')
    await settleUntil(() => wrapper.find('.modal-error').exists())

    expect(wrapper.get('.modal-error').text()).toContain('E_VALIDATION')
    expect(dialog.result).toBeNull()
    // No field carries the refusal — it names no editor field.
    expect(fieldErrorAt(wrapper, 'Variant name')).toBeUndefined()
    expect(textFieldError(wrapper)).toBeUndefined()
  })
})

describe('InstructionEditorDialog — the live NUL message carries the measured index (round-1 P2-3)', () => {
  it('a pasted NUL marks the field with its code-point position', async () => {
    const { wrapper } = await openEditor()
    // 'a\0b': the NUL sits at code-point index 1 — the same unit the
    // backend's chars().position() measures.
    await wrapper.get('textarea').setValue('a\0b')
    expect(textAreaInvalid(wrapper)).toBe(true)
    expect(textFieldError(wrapper)).toContain('position 1')
    // A varied index — the position is measured, not a constant.
    await wrapper.get('textarea').setValue('ab\0cd')
    await flushPromises()
    expect(textFieldError(wrapper)).toContain('position 2')
  })
})

describe('InstructionEditorDialog — the lifted mirrors stay the mock twins (source pins)', () => {
  // The lift (D-296 reading 6) copied the mock layer's validator
  // primitives byte for byte; nothing at runtime ties the two — the
  // source scans do (the OUTPUTS_NO_TEXT pin's pattern, D-290 P3-3).
  // The extracted blocks strip comment lines (the comments are each
  // file's own prose) and the `export ` prefix (the lift's one
  // deliberate difference) before comparing.
  const readSource = (relative: string): string =>
    readFileSync(new URL(relative, import.meta.url), 'utf8')
  const codeOf = (source: string, pattern: RegExp): string => {
    const match = source.match(pattern)?.[0]
    if (match === undefined) throw new Error(`source pin: the block was not found`)
    return match
      .split('\n')
      .filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line))
      .join('\n')
      .replace(/export /g, '')
  }

  it('the trim, the fold, and the name scan equal the mock twins byte for byte', () => {
    const shared = readSource('./variant-text.ts')
    const mock = readSource('../../ipc/mock/commands.ts')

    const trimBlock =
      /const RUST_TRIM =[\s\S]*?function rustTrim\(value: string\): string \{\n {2}return value\.replace\(RUST_TRIM_RE, ''\)\n\}/
    expect(codeOf(shared, trimBlock)).toBe(codeOf(mock, trimBlock))

    const foldBlock =
      /const asciiFold = \(value: string\): string => value\.replace\(\/\[A-Z\]\/g, \(c\) => c\.toLowerCase\(\)\)/
    expect(codeOf(shared, foldBlock)).toBe(codeOf(mock, foldBlock))

    const scanBlock = /function firstNameOffense\(trimmed: string\): \{[\s\S]*?\n\}/
    expect(codeOf(shared, scanBlock)).toBe(codeOf(mock, scanBlock))
  })

  it('the reserved-line walk equals the mock twin byte for byte — markers, split, scan', () => {
    const shared = readSource('./variant-text.ts')
    const mock = readSource('../../ipc/mock/commands.ts')

    const markersBlock = /const BEGIN_MARKER = [^\n]*\nconst END_MARKER = [^\n]*/
    expect(codeOf(shared, markersBlock)).toBe(codeOf(mock, markersBlock))

    const splitBlock = /function splitBuiltForm\(text: string\): string\[\] \{[\s\S]*?\n\}/
    expect(codeOf(shared, splitBlock)).toBe(codeOf(mock, splitBlock))

    const reservedBlock =
      /function findReservedLine\(text: string\): \{ line: number; marker: string \} \| null \{[\s\S]*?\n\}/
    expect(codeOf(shared, reservedBlock)).toBe(codeOf(mock, reservedBlock))
  })
})

describe('InstructionEditorDialog — the Delete flow (T-194, LIB-023/024, UI-010, D-299)', () => {
  /** The rows' delete icon buttons in display order. */
  const deleteButtons = (wrapper: VueWrapper) =>
    wrapper.findAll('.ie-variant-row .cell-icon--delete')

  /** The editor's delete confirmation (the internal chain's dialog). */
  const confirmDialog = (wrapper: VueWrapper) =>
    wrapper
      .findAll('dialog')
      .find((dialog) => dialog.element.querySelector('h2')?.textContent === 'Delete variant')
      ?.element as HTMLDialogElement | undefined

  /** The confirmation's verdict button (delete/cancel). */
  const confirmButton = (wrapper: VueWrapper, value: string) =>
    wrapper
      .findAll('dialog')
      .find((dialog) => dialog.element.querySelector('h2')?.textContent === 'Delete variant')
      ?.findAll('button')
      .find((button) => button.attributes('value') === value)

  /** The world's active projects, in `sort_order`. */
  const worldProjects = () =>
    mockState()
      .projects.filter((row) => row.state === 'active')
      .sort((a, b) => a.sortOrder - b.sortOrder)

  /**
   * A third active project joins the world (the §5.7 posture: the test
   * states its own rows — a structured clone of a fixture project with
   * a fresh id and the next `sort_order`; the count test needs three
   * assignments, the profile seeds two projects).
   */
  const addThirdProject = (): string => {
    const state = mockState()
    const template = state.projects.find((row) => row.state === 'active')
    if (template === undefined) throw new Error('world has no active project')
    const clone = structuredClone(template)
    clone.id = 'test-project-third'
    clone.name = 'Third'
    clone.label = 'T3'
    clone.sortOrder = Math.max(...state.projects.map((row) => row.sortOrder)) + 1
    state.projects.push(clone)
    return clone.id
  }

  it('the confirmation names the variant and the number of affected projects (LIB-023)', async () => {
    // Three assignments over three projects: the deleted variant is a
    // PLAIN target on one project and an EXTEND cell's base on another
    // (DB-012 moves both), the third holds the main (it does not move).
    // The count is ONLY the labels naming the deleted variant — not
    // every label of the row (2 of 3), and not the main-naming subset
    // reversed (1): the round-1 review's direction pin.
    const world = storedInstruction(
      mockState().library.find((item) => item.kind === 'instruction')?.id ?? '',
    )
    const alt = world.variants.find((variant) => !variant.isMain)!
    const main = world.variants.find((variant) => variant.isMain)!
    const projects = worldProjects()
    const third = addThirdProject()
    await ipc.commands.assignmentSet(projects[0]!.id, world.id, true, alt.id)
    // The extend cell's base is the variant the cell holds when "+"
    // was pressed (MAIN-034) — assign first, then setCustom extend.
    await ipc.commands.assignmentSet(projects[1]!.id, world.id, true, alt.id)
    await ipc.commands.assignmentSetCustom(projects[1]!.id, world.id, 'supplement', 'extend')
    await ipc.commands.assignmentSet(third, world.id, true, main.id)

    const { wrapper, store } = await openEditor((rows) => rows.find((r) => r.id === world.id))
    const storeRow = store.byId.get(world.id)
    if (storeRow === undefined || storeRow.kind !== 'instruction') throw new Error('row left')
    const altName = storeRow.variants.find((variant) => variant.id === alt.id)!.name

    await deleteButtons(wrapper)[1]!.trigger('click')
    await flushPromises()

    const confirm = confirmDialog(wrapper)
    expect(confirm).toBeDefined()
    const text = confirm!.querySelector('.modal-text')?.textContent ?? ''
    expect(text).toContain(altName)
    // The shipped en catalog's `other` form over the variant-naming
    // subset: the plain target and the extend base move (2), the
    // main-naming label does not (the total is 3, a reversed filter
    // would say 1).
    expect(text).toContain('2 projects are affected.')
  })

  it('the empty count names zero — a variant no project holds deletes over "no projects are affected."', async () => {
    const { wrapper } = await openEditor()

    await deleteButtons(wrapper)[1]!.trigger('click')
    await flushPromises()

    const text = confirmDialog(wrapper)!.querySelector('.modal-text')?.textContent ?? ''
    expect(text).toContain('no projects are affected.')
  })

  it('confirming calls variant_delete with the row id and the null replacement; the fold lands, the confirm closes, the editor stays', async () => {
    const { wrapper, store, row, dialog } = await openEditor()
    const alt = row.variants.find((variant) => !variant.isMain)!

    // D-272: the spy records the wire call and delegates to the
    // captured original — the fold consumes the REAL answer.
    const real = ipc.commands.variantDelete
    const calls: Array<{ id: string; replacement: string | null }> = []
    vi.spyOn(ipc.commands, 'variantDelete').mockImplementation(async (id, replacement) => {
      calls.push({ id, replacement })
      return real(id, replacement)
    })

    await deleteButtons(wrapper)[1]!.trigger('click')
    await flushPromises()
    await confirmButton(wrapper, 'delete')!.trigger('click')
    await settleUntil(() => variantsOf(store, row.id).length === 1)

    // The command: the deleted id, the LIB-023/D-125-C3 default.
    expect(calls).toEqual([{ id: alt.id, replacement: null }])
    const storeRow = store.byId.get(row.id)
    if (storeRow === undefined || storeRow.kind !== 'instruction') throw new Error('row left')
    expect(storeRow.variants.map((variant) => variant.id)).toEqual([row.variants[0]!.id])
    expect(storeRow.variantCount).toBe(1)
    // The confirmation is gone; the editor stays open for further work.
    expect(confirmDialog(wrapper)).toBeUndefined()
    expect(dialog.open).toBe(true)
    expect(dialog.result).toBeNull()
  })

  it('cancel closes the confirmation and deletes nothing', async () => {
    const { wrapper, store, row } = await openEditor()
    const before = JSON.stringify(store.byId.get(row.id))
    const real = ipc.commands.variantDelete
    const calls: Array<{ id: string; replacement: string | null }> = []
    vi.spyOn(ipc.commands, 'variantDelete').mockImplementation(async (id, replacement) => {
      calls.push({ id, replacement })
      return real(id, replacement)
    })

    await deleteButtons(wrapper)[1]!.trigger('click')
    await flushPromises()
    await confirmButton(wrapper, 'cancel')!.trigger('click')
    await flushPromises()

    expect(calls).toEqual([])
    expect(confirmDialog(wrapper)).toBeUndefined()
    expect(JSON.stringify(store.byId.get(row.id))).toBe(before)
  })

  it('closing the confirmation with its own Esc deletes nothing (the close verdict)', async () => {
    const { wrapper, store, row } = await openEditor()
    const before = JSON.stringify(store.byId.get(row.id))
    const real = ipc.commands.variantDelete
    const calls: Array<{ id: string; replacement: string | null }> = []
    vi.spyOn(ipc.commands, 'variantDelete').mockImplementation(async (id, replacement) => {
      calls.push({ id, replacement })
      return real(id, replacement)
    })

    await deleteButtons(wrapper)[1]!.trigger('click')
    await flushPromises()
    // The confirm's own Esc: BaseModal's topmost-dialog rule closes it
    // with the canonical 'close' verdict — a verdict that deletes
    // nothing, exactly like cancel.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()

    expect(calls).toEqual([])
    expect(confirmDialog(wrapper)).toBeUndefined()
    expect(JSON.stringify(store.byId.get(row.id))).toBe(before)
  })

  it('cancel then REOPEN then confirm deletes — the second cycle survives the null reset (round-2 P1)', async () => {
    // The regression the battery lacked: every earlier test ran ONE
    // dialog cycle per editor, and `useDialog.show()` resets the
    // result to null — a real reactive change after any previous
    // verdict. A watcher that treated that reset as a verdict would
    // wipe the freshly captured id and silently no-op this deletion.
    const { wrapper, store, row } = await openEditor()
    const alt = row.variants.find((variant) => !variant.isMain)!
    const real = ipc.commands.variantDelete
    const calls: Array<{ id: string; replacement: string | null }> = []
    vi.spyOn(ipc.commands, 'variantDelete').mockImplementation(async (id, replacement) => {
      calls.push({ id, replacement })
      return real(id, replacement)
    })

    // Cycle 1: cancel.
    await deleteButtons(wrapper)[1]!.trigger('click')
    await flushPromises()
    await confirmButton(wrapper, 'cancel')!.trigger('click')
    await flushPromises()
    expect(calls).toEqual([])

    // Cycle 2: reopen, confirm — the deletion must land.
    await deleteButtons(wrapper)[1]!.trigger('click')
    await flushPromises()
    await confirmButton(wrapper, 'delete')!.trigger('click')
    await settleUntil(() => variantsOf(store, row.id).length === 1)

    expect(calls).toEqual([{ id: alt.id, replacement: null }])
    expect(confirmDialog(wrapper)).toBeUndefined()
  })

  it('two consecutive deletions in one editor session both land (round-2 P1)', async () => {
    // The editor stays open after a deletion (its own test pins that),
    // so a second delete rides the SAME dialog state — the reset-'
    // null'-as-verdict bug would lose this one too.
    const world = storedInstruction(
      mockState().library.find((item) => item.kind === 'instruction')?.id ?? '',
    )
    await ipc.commands.variantCreate(world.id, 'Variant 2', 'empty')

    const { wrapper, store } = await openEditor((rows) => rows.find((r) => r.id === world.id))
    const storeRow = store.byId.get(world.id)
    if (storeRow === undefined || storeRow.kind !== 'instruction') throw new Error('row left')
    const alts = storeRow.variants.filter((variant) => !variant.isMain)
    const real = ipc.commands.variantDelete
    const calls: Array<{ id: string; replacement: string | null }> = []
    vi.spyOn(ipc.commands, 'variantDelete').mockImplementation(async (id, replacement) => {
      calls.push({ id, replacement })
      return real(id, replacement)
    })

    // First deletion: Variant 2 (display index 2).
    await deleteButtons(wrapper)[2]!.trigger('click')
    await flushPromises()
    await confirmButton(wrapper, 'delete')!.trigger('click')
    await settleUntil(() => variantsOf(store, world.id).length === 2)

    // Second deletion: Variant 1 (now the last alternative, index 1).
    await deleteButtons(wrapper)[1]!.trigger('click')
    await flushPromises()
    await confirmButton(wrapper, 'delete')!.trigger('click')
    await settleUntil(() => variantsOf(store, world.id).length === 1)

    expect(calls).toEqual([
      { id: alts[1]!.id, replacement: null },
      { id: alts[0]!.id, replacement: null },
    ])
    expect(confirmDialog(wrapper)).toBeUndefined()
  })

  it('deleting a NON-selected variant leaves the selection on its id — no shift (R5)', async () => {
    // A third variant joins the world: Main, Variant 1, Variant 2.
    // The LAST row is selected and the MIDDLE one deleted — the one
    // direction an index-keyed selection cannot survive (a row BEFORE
    // the selected id is removed; a stored index would point past the
    // shortened list or at another variant). The round-1 review:
    // selecting an earlier row and deleting a later one would pass an
    // index-keyed selection too.
    const world = storedInstruction(
      mockState().library.find((item) => item.kind === 'instruction')?.id ?? '',
    )
    await ipc.commands.variantCreate(world.id, 'Variant 2', 'empty')

    const { wrapper, store } = await openEditor((rows) => rows.find((r) => r.id === world.id))
    await rowButtons(wrapper)[2]!.trigger('click') // select Variant 2 (the last)
    await flushPromises()

    // The real user path: the click lands on a FOCUSED delete button
    // (trigger() alone dispatches no focus) — the button the fold is
    // about to unmount, whose loss would drop focus to body without
    // the focus seam.
    const deleteButton = deleteButtons(wrapper)[1]!
    ;(deleteButton.element as HTMLButtonElement).focus()
    await deleteButton.trigger('click') // delete Variant 1 (the middle)
    await flushPromises()
    await confirmButton(wrapper, 'delete')!.trigger('click')
    await settleUntil(() => variantsOf(store, world.id).length === 2)

    // The selection never moved: the pressed row is Variant 2 still —
    // at its new display position (1), by id, not by a shifted index.
    expect(pressedIndex(wrapper)).toBe(1)
    expect(rowButtons(wrapper)[1]!.text()).toContain('Variant 2')
    expect((variantNameInput(wrapper).element as HTMLInputElement).value).toBe('Variant 2')
    // Focus does not drop to body: the selected row's button holds it.
    expect(document.activeElement).toBe(rowButtons(wrapper)[1]!.element)
  })

  it('deleting the SELECTED variant moves the selection to the surviving main, by id — the drafts re-key', async () => {
    const { wrapper, store, row } = await openEditor()
    await rowButtons(wrapper)[1]!.trigger('click') // select Variant 1
    await flushPromises()

    // The real user path: the click lands on a FOCUSED delete button —
    // the button the fold unmounts, whose loss would drop focus to
    // body without the focus seam.
    const deleteButton = deleteButtons(wrapper)[1]!
    ;(deleteButton.element as HTMLButtonElement).focus()
    await deleteButton.trigger('click')
    await flushPromises()
    await confirmButton(wrapper, 'delete')!.trigger('click')
    // The fold AND the re-keyed text fetch must both have landed.
    await settleUntil(
      () =>
        variantsOf(store, row.id).length === 1 &&
        (wrapper.get('textarea').element as HTMLTextAreaElement).value.length > 0,
    )

    // The pressed row is the main (the assignments' destination,
    // DB-012; D-299 reading 3) — by id, never by position.
    expect(pressedIndex(wrapper)).toBe(0)
    expect(rowOf(wrapper, 0).find('.ie-main-badge').exists()).toBe(true)
    expect((variantNameInput(wrapper).element as HTMLInputElement).value).toBe('Main')
    expect(document.activeElement).toBe(rowButtons(wrapper)[0]!.element)
  })

  it('a refused delete surfaces the envelope in the error region and touches nothing (UI-011)', async () => {
    const { wrapper, store, row } = await openEditor()
    const before = JSON.stringify(store.byId.get(row.id))
    // The refusal path's presentation is the dialog's duty (the store
    // returns the outcome untouched, its own spec pins the envelope):
    // the canned refusal rides a store-action stub (D-272).
    const envelope = {
      code: 'E_VALIDATION',
      message_key: 'errors.validation',
      params: { field: 'id', value: 'variant-1', reason: 'the last active variant' },
      details: null,
    } as const
    vi.spyOn(store, 'deleteVariant').mockResolvedValueOnce({ ok: false, error: envelope })

    await deleteButtons(wrapper)[1]!.trigger('click')
    await flushPromises()
    await confirmButton(wrapper, 'delete')!.trigger('click')
    await flushPromises()

    expect(wrapper.get('.modal-error').text()).toContain('variant-1')
    // Nothing deleted, nothing selected: the refusal touched nothing.
    expect(JSON.stringify(store.byId.get(row.id))).toBe(before)
    expect(confirmDialog(wrapper)).toBeUndefined()
    expect(pressedIndex(wrapper)).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// T-195: the History flow (LIB-026/027, UI-002/003, D-303 readings 5, 9)
// ---------------------------------------------------------------------------

describe('InstructionEditorDialog — the History flow (T-195, D-303 reading 5)', () => {
  /** The editor's History button (the action row's first button — the
   * i18n label's own word). */
  const historyButton = (wrapper: VueWrapper) =>
    wrapper.findAll('.modal-actions .btn').find((button) => button.text() === 'History')

  /** The history panel (the editor's internal chain — the dialog
   * titling itself "History — …"). */
  const historyDialog = (wrapper: VueWrapper) =>
    wrapper
      .findAll('dialog')
      .find((dialog) =>
        (dialog.element.querySelector('h2')?.textContent ?? '').startsWith('History'),
      )?.element as HTMLDialogElement | undefined

  /** The restore confirmation (the panel's own internal chain, one
   * level deeper). */
  const restoreConfirmButton = (wrapper: VueWrapper, value: string) =>
    wrapper
      .findAll('dialog')
      .find((dialog) => dialog.element.querySelector('h2')?.textContent === 'Restore variant')
      ?.findAll('button')
      .find((button) => button.attributes('value') === value)

  it('the History button opens the panel over the payload ids', async () => {
    const { wrapper, row } = await openEditor()

    expect(historyDialog(wrapper)).toBeUndefined()
    await historyButton(wrapper)!.trigger('click')
    await flushPromises()

    const panel = historyDialog(wrapper)
    expect(panel).toBeDefined()
    expect(panel!.querySelector('h2')?.textContent).toContain(row.title)
    // The panel is the editor's OWN chain — the editor stays mounted
    // under it.
    expect(rowButtons(wrapper).length).toBeGreaterThan(0)
  })

  it('the button rests while a save is in flight (rule 7) — the intent and the affordance both', async () => {
    const { wrapper, store, dialog } = await openEditor()
    let release!: (outcome: { ok: true }) => void
    const gate = new Promise<{ ok: true }>((resolve) => {
      release = resolve
    })
    vi.spyOn(store, 'updateVariant').mockImplementationOnce(() => gate)

    await wrapper.get('textarea').setValue('In-flight body.')
    await buttonByValue(wrapper, 'save')!.trigger('click')
    await flushPromises()

    // The affordance rests — announced (T-507/D-447), the dim class
    // on, no native disable…
    expect(historyButton(wrapper)!.attributes('disabled')).toBeUndefined()
    expect((historyButton(wrapper)!.element as HTMLButtonElement).disabled).toBe(false)
    expect(historyButton(wrapper)!.attributes('aria-disabled')).toBe('true')
    expect(historyButton(wrapper)!.classes('btn-resting')).toBe(true)
    // …and the intent holds: even a forced click on the resting button
    // opens nothing (the onHistory guard).
    await historyButton(wrapper)!.trigger('click')
    await flushPromises()
    expect(historyDialog(wrapper)).toBeUndefined()

    // The release completes the save: the editor closes with 'save'
    // (the T-192 flow), the resting state was the pin.
    release({ ok: true })
    await settleUntil(() => historyDialog(wrapper) === undefined && dialog.result === 'save')
  })

  it('restoring from the panel returns the row, keeps the selection and the draft (D-303 reading 9)', async () => {
    const { wrapper, store, row } = await openEditor()
    // A deleted variant the panel can bring back (staged through the
    // mock before the editor opened).
    const created = await ipc.commands.variantCreate(row.id, 'Phoenix', 'empty')
    await ipc.commands.variantDelete(created.id, null)
    await store.load()
    await settleUntil(() => variantsOf(store, row.id).length === 2)

    // The draft: the selected variant's unsaved text — the fact the
    // restore flow must never disturb.
    await wrapper.get('textarea').setValue('The unsaved draft.')

    await historyButton(wrapper)!.trigger('click')
    await settleUntil(() => historyDialog(wrapper) !== undefined)
    const restoreButton = historyDialog(wrapper)!.querySelector('.hist-restore-btn') as
      HTMLButtonElement | undefined
    expect(restoreButton).toBeDefined()
    ;(restoreButton as HTMLButtonElement).click()
    await flushPromises()
    await restoreConfirmButton(wrapper, 'restore')!.trigger('click')
    await settleUntil(() => variantsOf(store, row.id).length === 3)

    // The fold landed behind the panel: the editor's list carries the
    // restored row; the selection NEVER moved (R5 — the pressed row is
    // still the main).
    expect(variantsOf(store, row.id).map((variant) => variant.id)).toContain(created.id)
    expect(pressedIndex(wrapper)).toBe(0)
    // The draft survived the whole flow (the panel, the restore, the
    // reload).
    expect(wrapper.get('textarea').element.value).toBe('The unsaved draft.')

    // The panel's own Esc hands control back to the editor.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    expect(historyDialog(wrapper)).toBeUndefined()
    expect(wrapper.get('textarea').element.value).toBe('The unsaved draft.')
  })
})

// ---------------------------------------------------------------------------
// The custom mode's MAIN-034 pair (T-357): the mode radios (the stored
// mode restoring on reopen, replace the default), the untouched-draft
// swap (the base variant's copy clearing on extend and restoring back),
// the ALG-023 Preview composition, and the mode riding the save. The
// oracle for every arm is the spec literal / the mock's STORED facts
// (variant_get's answer — the tree carries no content), never the
// dialog's own derivation.
// ---------------------------------------------------------------------------
describe('InstructionEditorDialog — the custom mode pair (T-357, MAIN-034)', () => {
  /** The two mode radios, in DOM order (replace first). */
  const modeRadios = (wrapper: VueWrapper) => wrapper.findAll('input[type="radio"]')

  /** The independent text oracle: the mock's STORED variant body. */
  const storedBody = async (id: string): Promise<string> => {
    const answer = await ipc.commands.variantGet(id)
    return answer.content
  }

  /** The first instruction row's variant ids, narrowed. */
  function variantIds(row: LibraryInstructionRow): {
    main: LibraryVariantRow
    alt: LibraryVariantRow
  } {
    const main = row.variants.find((variant) => variant.isMain)
    const alt = row.variants.find((variant) => !variant.isMain)
    if (main === undefined || alt === undefined) throw new Error('world lacks the variant pair')
    return { main, alt }
  }

  it('opens on the replace default with the base variant copy as the untouched draft', async () => {
    // MAIN-034's own parenthetical: "Fully replaces…" is the default.
    // The fresh "+" draft IS the base variant's copy (the prototype's
    // optionText opening — the untouched draft the swap speaks of):
    // the oracle is the mock's stored main body, read past the dialog.
    const pid = mockState().projects[0]!.id
    const { wrapper, row } = await openEditor(undefined, {
      projectId: pid,
      mode: 'custom',
      projectName: 'quotameter',
    })
    const { main } = variantIds(row)
    const radios = modeRadios(wrapper)
    expect(radios).toHaveLength(2)
    expect((radios[0]!.element as HTMLInputElement).checked).toBe(true)
    expect((radios[1]!.element as HTMLInputElement).checked).toBe(false)
    // The copy: the replace field holds the main variant's body.
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe(
      await storedBody(main.id),
    )
    // The supplemented-pair hint is replace mode's absence (MAIN-034:
    // "The supplement mode shows which instruction and variant…").
    expect(wrapper.find('.ie-mode-base').exists()).toBe(false)
    // A fresh cell holds no stored text — the invisibility note is
    // the existing cell's own honesty marker, not the fresh world's.
    expect(wrapper.find('.ie-custom-note').exists()).toBe(false)
  })

  it('on a variant-backed cell the copy is the ASSIGNED variant, not the main', async () => {
    // The base is "the one assigned in the cell when '+' was pressed"
    // (MAIN-034): a Spanish-… a variant-backed cell's copy comes from
    // ITS variant. The oracle: the alternative's stored body.
    const pid = mockState().projects[0]!.id
    const { store, row } = await openEditor()
    const { alt } = variantIds(row)
    await store.setAssignment(pid, row.id, true, alt.id)
    const { wrapper } = await openEditor(undefined, {
      projectId: pid,
      mode: 'custom',
      projectName: 'quotameter',
    })
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe(
      await storedBody(alt.id),
    )
    expect((modeRadios(wrapper)[0]!.element as HTMLInputElement).checked).toBe(true)
    // A variant assignment is a FRESH cell (no stored custom text):
    // the invisibility note must NOT render here (round-2 review
    // P2-1 — the label's own mode is 'variant', not a stored mode).
    expect(wrapper.find('.ie-custom-note').exists()).toBe(false)
    // The untouched replace close is the SILENT D-355 success here —
    // the hint guard compares the NORMALIZED stored mode, never the
    // raw label's 'variant' (round-2 review P2-2; the raw-mode
    // mutant fires a false hint and holds the window open).
    const wireSpy = vi.spyOn(ipc.commands, 'assignmentSetCustom')
    await buttonByValue(wrapper, 'save')!.trigger('click')
    await flushPromises()
    expect(wireSpy).not.toHaveBeenCalled()
    expect(wrapper.find('.ie-mode-notice').exists()).toBe(false)
  })

  it('the untouched copy clears on extend and restores on empty replace (the swap)', async () => {
    // The spec's own sentence, both arms: "switching to extend clears
    // an untouched draft (a supplement starts from empty), switching
    // back to an empty replace restores it."
    const pid = mockState().projects[0]!.id
    const { wrapper, row } = await openEditor(undefined, {
      projectId: pid,
      mode: 'custom',
      projectName: 'quotameter',
    })
    const { main } = variantIds(row)
    const copy = await storedBody(main.id)
    const field = wrapper.get('textarea')
    expect((field.element as HTMLTextAreaElement).value).toBe(copy)

    await modeRadios(wrapper)[1]!.setValue(true)
    expect((field.element as HTMLTextAreaElement).value).toBe('')

    await modeRadios(wrapper)[0]!.setValue(true)
    expect((field.element as HTMLTextAreaElement).value).toBe(copy)
  })

  it('a touched draft survives the switch both ways — a mode change never moves the user words', async () => {
    // The swap arms fire on the UNTOUCHED copy and the EMPTY field
    // only: a typed draft carries across both switches (the
    // prototype's flow — the text survives unless the specific
    // untouched/empty conditions hold).
    const pid = mockState().projects[0]!.id
    const { wrapper } = await openEditor(undefined, {
      projectId: pid,
      mode: 'custom',
      projectName: 'quotameter',
    })
    const field = wrapper.get('textarea')
    await field.setValue('The user typed this.')
    await modeRadios(wrapper)[1]!.setValue(true)
    expect((field.element as HTMLTextAreaElement).value).toBe('The user typed this.')
    await modeRadios(wrapper)[0]!.setValue(true)
    expect((field.element as HTMLTextAreaElement).value).toBe('The user typed this.')
  })

  it('the extend hint names the appended-to pair and the placeholder switches', async () => {
    // MAIN-034: "The supplement mode shows which instruction and
    // variant it appends after." The pair comes from the store row's
    // own names (title + the base variant's name).
    const pid = mockState().projects[0]!.id
    const { wrapper, row } = await openEditor(undefined, {
      projectId: pid,
      mode: 'custom',
      projectName: 'quotameter',
    })
    const { main } = variantIds(row)
    expect(wrapper.get('textarea').attributes('placeholder')).toBe(
      'Write the custom instruction text…',
    )
    await modeRadios(wrapper)[1]!.setValue(true)
    // The mode-base line reads through its parity name span (the
    // textContent carries the pair twice — D-492/T-571); the visible
    // twin carries the same composed sentence aria-hidden.
    expect(wrapper.get('.ie-mode-base .visually-hidden').text()).toBe(
      `Appended after: ${row.title} — ${main.name}`,
    )
    expect(wrapper.get('.ie-mode-base span[aria-hidden="true"]').text()).toBe(
      `Appended after: ${row.title} — ${main.name}`,
    )
    expect(wrapper.get('textarea').attributes('placeholder')).toBe(
      'Write the text to append to the library variant…',
    )
  })

  it('the extend save carries extend and the fold lands the base beside the supplement', async () => {
    // The mode rides the wire (§7.10's mode contract): the extend send
    // stores the base variant BESIDE the supplement (§6.2's third
    // shape, D-238) — the folded label names the base (an unassigned
    // cell's "+" adopts the ACTIVE MAIN, D-238's resolution) and the
    // extend mode.
    const pid = mockState().projects[0]!.id
    const { wrapper, store, row, dialog } = await openEditor(undefined, {
      projectId: pid,
      mode: 'custom',
      projectName: 'quotameter',
    })
    const { main } = variantIds(row)
    const real = ipc.commands.assignmentSetCustom.bind(ipc.commands)
    let wireSettled = false
    const wireSpy = vi
      .spyOn(ipc.commands, 'assignmentSetCustom')
      .mockImplementation(async (projectId, instructionId, content, mode, options) => {
        try {
          return await real(projectId, instructionId, content, mode, options)
        } finally {
          wireSettled = true
        }
      })

    await modeRadios(wrapper)[1]!.setValue(true) // the untouched copy clears
    await wrapper.get('textarea').setValue('The supplement body.')
    await buttonByValue(wrapper, 'save')!.trigger('click')
    await settleUntil(() => wireSettled && dialog.result !== null)

    expect(wireSpy).toHaveBeenCalledTimes(1)
    expect(wireSpy.mock.calls[0]?.slice(0, 4)).toEqual([
      pid,
      row.id,
      'The supplement body.',
      'extend',
    ])
    const folded = store.byId.get(row.id)
    if (folded === undefined || folded.kind !== 'instruction') throw new Error('row left')
    const label = folded.labels.find((candidate) => candidate.projectId === pid)
    expect(label).toMatchObject({ variantId: main.id, mode: 'extend' })
    expect(dialog.result).toBe('save')
  })

  it('a mode-only switch cannot close as a success — the window stays with the hint (round-1 P2-2)', async () => {
    // The dirty gate's mode arm: the radio flipped with nothing typed
    // sends nothing (the stored text has no read command, D-187 — a
    // text-preserving conversion cannot be composed, and the empty
    // field would erase a stored replace text), but the old silent
    // close-as-save lied — the user's expressed intent landed
    // nowhere. The window STAYS OPEN with the fixed catalog hint;
    // typing (the fix in motion) clears it, and the supplement draft
    // is the send.
    const pid = mockState().projects[0]!.id
    const { store, row } = await openEditor()
    await store.setAssignmentCustom(pid, row.id, 'Stored per-project text.', 'replace')
    const real = ipc.commands.assignmentSetCustom.bind(ipc.commands)
    let wireSettled = false
    const wireSpy = vi
      .spyOn(ipc.commands, 'assignmentSetCustom')
      .mockImplementation(async (projectId, instructionId, content, mode, options) => {
        try {
          return await real(projectId, instructionId, content, mode, options)
        } finally {
          wireSettled = true
        }
      })

    const { wrapper, dialog } = await openEditor(undefined, {
      projectId: pid,
      mode: 'custom',
      projectName: 'quotameter',
    })
    await modeRadios(wrapper)[1]!.setValue(true)
    await buttonByValue(wrapper, 'save')!.trigger('click')
    await flushPromises()

    expect(wireSpy).not.toHaveBeenCalled()
    expect(dialog.result).toBeNull()
    expect(wrapper.get('.ie-mode-notice').text()).toContain('stored together with the text')
    // The mode-notice's parity pair (D-492/T-571): the name span
    // carries the full line, the visible twin is aria-hidden.
    expect(wrapper.get('.ie-mode-notice .visually-hidden').text()).toBe(
      'The mode is stored together with the text — type the text, then save.',
    )
    expect(wrapper.get('.ie-mode-notice span[aria-hidden="true"]').text()).toBe(
      'The mode is stored together with the text — type the text, then save.',
    )
    // A mode move clears the hint too (round-2 review P3-2) — the
    // stale hint must not outlive its arm.
    await modeRadios(wrapper)[0]!.setValue(true)
    expect(wrapper.find('.ie-mode-notice').exists()).toBe(false)
    // The fix in motion clears the hint (typing); the supplement
    // draft is the send — the window closes as the real save it now
    // is. (The untouched same-mode close's silence is the neighboring
    // test's own pin.)
    await modeRadios(wrapper)[1]!.setValue(true)
    await wrapper.get('textarea').setValue('The supplement body.')
    expect(wrapper.find('.ie-mode-notice').exists()).toBe(false)
    await buttonByValue(wrapper, 'save')!.trigger('click')
    await settleUntil(() => wireSettled && dialog.result !== null)
    expect(dialog.result).toBe('save')
  })

  it('an untouched same-mode close stays the silent success (the D-355 posture, unbroken)', async () => {
    // The mode-only arm must not catch the plain open-look-close: no
    // radio moved — the checked mode IS the stored one — and the
    // untouched close closes silently, the stored text intact.
    const pid = mockState().projects[0]!.id
    const { store, row } = await openEditor()
    await store.setAssignmentCustom(pid, row.id, 'Stored per-project text.', 'replace')
    const wireSpy = vi.spyOn(ipc.commands, 'assignmentSetCustom')

    const { wrapper, dialog } = await openEditor(undefined, {
      projectId: pid,
      mode: 'custom',
      projectName: 'quotameter',
    })
    await buttonByValue(wrapper, 'save')!.trigger('click')
    await flushPromises()

    expect(wireSpy).not.toHaveBeenCalled()
    expect(dialog.result).toBe('save')
    expect(wrapper.find('.ie-mode-notice').exists()).toBe(false)
  })

  it('the fresh swap round-trip re-keys the baseline — the restored copy saves nothing (round-1 P2-3)', async () => {
    // The restore arm's CLEAN re-key is a behavior of its own: extend
    // → replace on a fresh "+" puts the copy back AND re-keys the
    // baseline (keyText) — the save must send nothing (the demo's
    // freeze-the-copy behavior stays retired, D-381). A mutant that
    // assigns the draft without re-keying reds here: the save would
    // fire with the copy.
    const pid = mockState().projects[0]!.id
    const { wrapper, dialog } = await openEditor(undefined, {
      projectId: pid,
      mode: 'custom',
      projectName: 'quotameter',
    })
    const wireSpy = vi.spyOn(ipc.commands, 'assignmentSetCustom')

    await modeRadios(wrapper)[1]!.setValue(true) // the copy clears
    await modeRadios(wrapper)[0]!.setValue(true) // the copy restores
    await buttonByValue(wrapper, 'save')!.trigger('click')
    await flushPromises()

    expect(wireSpy).not.toHaveBeenCalled()
    expect(dialog.result).toBe('save')
  })

  it('the replace mode previews the draft alone — no composition outside extend (round-1 P2-4)', async () => {
    // MAIN-034 composes "in extend mode": the fresh cell's replace
    // preview is the DRAFT (the copy) alone. A mutant dropping the
    // extend conjunct would hand compose(copy, copy) — two copies
    // joined — and red here.
    const pid = mockState().projects[0]!.id
    const { wrapper, row } = await openEditor(undefined, {
      projectId: pid,
      mode: 'custom',
      projectName: 'quotameter',
    })
    const { main } = variantIds(row)
    const copy = await storedBody(main.id)
    const real = ipc.commands.markdownPreview.bind(ipc.commands)
    const previewed: string[] = []
    vi.spyOn(ipc.commands, 'markdownPreview').mockImplementation(async (text, options) => {
      previewed.push(text)
      return real(text, options)
    })

    expect((modeRadios(wrapper)[0]!.element as HTMLInputElement).checked).toBe(true)
    await wrapper.findAll('[role="tab"]')[1]!.trigger('click')
    await flushPromises()
    expect(previewed).toEqual([copy])
  })

  it('the base copy fetch surfaces an envelope refusal in the error region (the fetch-failed posture)', async () => {
    // The copy's variant_get can refuse (§7.10 envelope): the error
    // region renders it, the copy stays empty (the swap arms degrade
    // to no-ops), and the window stands. A non-envelope rejection is
    // a wiring bug and propagates — the fetchFailed posture the
    // selection fetch already carries.
    const pid = mockState().projects[0]!.id
    vi.spyOn(ipc.commands, 'variantGet').mockRejectedValue({
      code: 'E_VALIDATION',
      message_key: 'error.validation',
      params: { id: 'x' },
    })
    const { wrapper } = await openEditor(undefined, {
      projectId: pid,
      mode: 'custom',
      projectName: 'quotameter',
    })
    expect(wrapper.find('.modal-error').exists()).toBe(true)
    expect(wrapper.find('.modal-error').text()).toContain('E_VALIDATION')
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('')
  })

  it('an existing replace cell reopens empty with replace restored — an untouched close keeps the stored text', async () => {
    // The stored text has no read command (D-187): the reopen seeds NO
    // text (the honest posture — the field must not pretend to show
    // the stored bytes), the radios restore the stored mode, and the
    // untouched save sends nothing (D-355 reading 2's own pin, now
    // over a REAL stored cell built through the mock).
    const pid = mockState().projects[0]!.id
    const { store, row } = await openEditor()
    await store.setAssignmentCustom(pid, row.id, 'Stored per-project text.', 'replace')
    const wireSpy = vi.spyOn(ipc.commands, 'assignmentSetCustom')

    const { wrapper, dialog } = await openEditor(undefined, {
      projectId: pid,
      mode: 'custom',
      projectName: 'quotameter',
    })
    expect((modeRadios(wrapper)[0]!.element as HTMLInputElement).checked).toBe(true)
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('')
    // The stored text cannot be displayed (D-187) — the note says so
    // (round-1 review P2-1).
    expect(wrapper.get('.ie-custom-note').text()).toContain('cannot be displayed')

    await buttonByValue(wrapper, 'save')!.trigger('click')
    await flushPromises()
    expect(wireSpy).not.toHaveBeenCalled()
    expect(dialog.result).toBe('save')
  })

  it('an extend cell reopens in extend — the mode restores, the stored text stays invisible (MAIN-034)', async () => {
    // "The mode is stored per cell alongside the text … restored on
    // reopen": the extend radio is CHECKED at reopen and the hint
    // names the stored base pair. The supplement is unreadable
    // (D-187) — the field opens empty, and the SWAP ARMS DO NOT FIRE
    // on an existing cell (round-1 review P1-1): switching to replace
    // must NOT fabricate the base copy into the field (the user would
    // read it as their own stored text), and the stored-text note
    // names the invisibility in both tabs' view.
    const pid = mockState().projects[0]!.id
    const { store, row } = await openEditor()
    const { alt } = variantIds(row)
    await store.setAssignment(pid, row.id, true, alt.id)
    await store.setAssignmentCustom(pid, row.id, 'The stored supplement.', 'extend')

    const { wrapper } = await openEditor(undefined, {
      projectId: pid,
      mode: 'custom',
      projectName: 'quotameter',
    })
    expect((modeRadios(wrapper)[1]!.element as HTMLInputElement).checked).toBe(true)
    // The mode-base line reads through its parity name span; the twin
    // is aria-hidden (D-492/T-571).
    expect(wrapper.get('.ie-mode-base .visually-hidden').text()).toBe(
      `Appended after: ${row.title} — ${alt.name}`,
    )
    expect(wrapper.get('.ie-mode-base span[aria-hidden="true"]').text()).toBe(
      `Appended after: ${row.title} — ${alt.name}`,
    )
    // The supplement is unreadable (D-187) — the field opens empty,
    // and the stored-text note is the honesty marker (P2-1). The
    // note's pair carries the same sentence on both arms.
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('')
    expect(wrapper.get('.ie-custom-note .visually-hidden').text()).toBe(
      'This cell already holds per-project custom text that cannot be displayed here — saving replaces it.',
    )
    expect(wrapper.get('.ie-custom-note span[aria-hidden="true"]').text()).toBe(
      'This cell already holds per-project custom text that cannot be displayed here — saving replaces it.',
    )

    // The swap does NOT fire on an existing cell: the field stays
    // empty through a full mode round-trip — no fabricated copy.
    await modeRadios(wrapper)[0]!.setValue(true)
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('')
    await modeRadios(wrapper)[1]!.setValue(true)
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('')
  })

  it('the extend Preview composes the effective output — base, blank line, supplement (ALG-023)', async () => {
    // MAIN-034: "in extend mode the Preview tab composes the effective
    // cell output." The oracle is ALG-023's literal over the stored
    // facts: the base variant's body and the typed supplement joined
    // by exactly one blank line (the fixture bodies carry no BOM,
    // blank leading lines or trailing whitespace — normalize is the
    // identity on them, the composition is the join).
    const pid = mockState().projects[0]!.id
    const { wrapper, row } = await openEditor(undefined, {
      projectId: pid,
      mode: 'custom',
      projectName: 'quotameter',
    })
    const { main } = variantIds(row)
    const copy = await storedBody(main.id)
    const real = ipc.commands.markdownPreview.bind(ipc.commands)
    const previewed: string[] = []
    vi.spyOn(ipc.commands, 'markdownPreview').mockImplementation(async (text, options) => {
      previewed.push(text)
      return real(text, options)
    })

    await modeRadios(wrapper)[1]!.setValue(true) // the copy clears
    await wrapper.get('textarea').setValue('The supplement body.')
    await wrapper.findAll('[role="tab"]')[1]!.trigger('click')
    await flushPromises()

    expect(previewed).toContain(`${copy}\n\nThe supplement body.`)
    // The rendered panel shows the composition too — the user-visible
    // half of the same fact.
    expect(wrapper.get('.ie-preview').text()).toContain('The supplement body.')
  })

  it('the extend Preview on an empty supplement shows the base alone — the empty half contributes nothing', async () => {
    // ALG-023's edge over a REAL extend cell: the stored supplement is
    // unreadable (D-187), so the reopened extend field is empty — and
    // the empty half contributes nothing: the preview is the bare base
    // text (no dangling blank line), then follows the typed draft's
    // composition live.
    const pid = mockState().projects[0]!.id
    const { store, row } = await openEditor()
    await store.setAssignmentCustom(pid, row.id, 'The stored supplement.', 'extend')
    const { wrapper, row: reopened } = await openEditor(undefined, {
      projectId: pid,
      mode: 'custom',
      projectName: 'quotameter',
    })
    const { main } = variantIds(reopened)
    const copy = await storedBody(main.id)
    const real = ipc.commands.markdownPreview.bind(ipc.commands)
    const previewed: string[] = []
    vi.spyOn(ipc.commands, 'markdownPreview').mockImplementation(async (text, options) => {
      previewed.push(text)
      return real(text, options)
    })

    await wrapper.findAll('[role="tab"]')[1]!.trigger('click')
    await flushPromises()
    expect(previewed).toEqual([copy])

    await wrapper.get('textarea').setValue('More words.')
    await flushPromises()
    expect(previewed).toEqual([copy, `${copy}\n\nMore words.`])
  })

  it('the composition twins stay the mock layer twins (source pin)', () => {
    // The ALG-023 lift (T-357) copied the mock's T-358 twins into the
    // shared non-mock module byte-identically (the OUTPUTS_NO_TEXT
    // pin's pattern); nothing at runtime ties the two — the source
    // scan does. A future edit of either side drifts this pin instead
    // of the semantics.
    const readSource = (relative: string): string =>
      readFileSync(new URL(relative, import.meta.url), 'utf8')
    const mirror = readSource('./variant-text.ts')
    const mock = readSource('../../ipc/mock/commands.ts')
    const normalizeLiteral =
      /function normalizeVariantText\(content: string\): string \{\n((?:.|\n)*?)\n\}/
    const composeLiteral =
      /function composeExtend\(base: string, supplement: string\): string \{\n((?:.|\n)*?)\n\}/
    for (const [literal, shared, twin] of [
      [normalizeLiteral, mirror.match(normalizeLiteral)?.[1], mock.match(normalizeLiteral)?.[1]],
      [composeLiteral, mirror.match(composeLiteral)?.[1], mock.match(composeLiteral)?.[1]],
    ] as const) {
      void literal
      expect(shared).toBeDefined()
      expect(twin).toBeDefined()
      expect(shared).toBe(twin)
    }
  })
})
