// The add/rename section dialog (T-196, MAIN-015…023, LIB-030/031):
// the card's done-when halves that live at THIS window — the demo's
// three titles (openHeadingDialog: "Add section" / "Add sub-section
// under X" / "Rename section", the rename arm prefilled), the §6.9
// save-time name gate (trimmed 1–200 characters, one line, no NUL —
// one catalog message, D-341 reading 7), and the two send arms over
// the REAL mock (`heading_create` with the payload's level/parent;
// `heading_update`'s rename with exactly the payload's heading id).
// The dialog is the send's owner (the CreateInstructionDialog
// posture, D-341 reading 1): a success closes with 'save' — the tree
// already re-trued by the store action's reload or fold — a refusal
// keeps the window open and maps to the field ('name') or the UI-011
// region (anything else). The store folds' own battery lives in
// store.spec.ts; this spec pins the window's behavior.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, TeleportStub } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h, type PropType } from 'vue'
import HeadingDialog from './HeadingDialog.vue'
import type { HeadingPayload, HeadingResult } from './HeadingDialog.vue'
import { useDialog, type Dialog } from '../ui/useDialog'
import { useLibraryStore } from '../../stores/library/store'
import { ipc } from '../../ipc'
import { mockAppError } from '../../ipc/mock/errors'
import { mockState, resetMockState, type MockLibraryRow } from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'
import { i18n } from '../../i18n'

/** An empty instruction/headings world — every test seeds its own
 * library rows by hand (the §5.7 posture; the create-dialog spec's
 * builder twins). */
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
function instructionRow(id: string, position: number, title: string): MockLibraryRow {
  return {
    kind: 'instruction',
    id,
    position,
    title,
    state: 'active',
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

type HeadingDialogState = Dialog<HeadingPayload, HeadingResult>

const mounted: VueWrapper[] = []

/**
 * The harness wraps the dialog one level deep: a ROOT-level teleport
 * bypasses VTU's stub replacement (the stub never sees it), and these
 * contract pins render the teleport in place (T-549/D-485 — the real
 * dialog anchors at document.body; the anchor pin mounts unstubbed).
 */
const HeadingHost = defineComponent({
  components: { HeadingDialog },
  props: {
    dialog: {
      type: Object as PropType<Dialog<HeadingPayload, HeadingResult>>,
      required: true,
    },
  },
  setup(props) {
    return () => h(HeadingDialog, { dialog: props.dialog })
  },
})

beforeEach(() => {
  setActivePinia(createPinia())
  resetMockState(PROFILE)
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

/**
 * Opens the heading window the way the flow owners do (the grid's
 * header "+" / the row fragments): a real useDialog state shown with
 * the arm's payload, the component mounted attached (the BaseModal
 * open/focus flow needs a connected document).
 */
async function openHeading(
  payload: HeadingPayload,
  options: { readonly preload?: boolean } = {},
): Promise<{
  wrapper: VueWrapper
  store: ReturnType<typeof useLibraryStore>
  dialog: HeadingDialogState
}> {
  const store = useLibraryStore()
  if (options.preload !== false) await store.load()
  const dialog = useDialog<HeadingPayload, HeadingResult>()
  dialog.show(payload)
  const wrapper = mount(HeadingHost, {
    attachTo: document.body,
    // T-549/D-485: the dialog anchors at document.body now; these
    // contract pins render the teleport in place (the anchor pin
    // mounts unstubbed).
    // T-549/D-485 (review r1 P2-2): TeleportStub renders in place
    // WITHOUT remounting on re-render — the settle pin's same-element
    // read below needs the node to survive.
    global: { plugins: [i18n], stubs: { Teleport: TeleportStub } },
    props: { dialog },
  })
  await flushPromises()
  await flushPromises()
  mounted.push(wrapper)
  return { wrapper, store, dialog }
}

/** The name input (the dialog's only `input[type="text"]`). */
const nameInput = (wrapper: VueWrapper) => wrapper.find('input[type="text"]')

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

/** The Save / Cancel buttons (the text is the catalog copy). */
const buttonByText = (wrapper: VueWrapper, text: string) =>
  wrapper.findAll('button').find((button) => button.text() === text)

/**
 * Settles the macrotask queue, bounded by the named predicate: the
 * mock's write path records each real library change through
 * `recordMockRevision`, whose snapshot hash runs REAL webcrypto — a
 * libuv round trip a bare microtask flush misses (the
 * create-dialog spec's helper). Exceeding the bound fails the setup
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

describe('HeadingDialog — the titles follow the payload (the demo openHeadingDialog)', () => {
  it('the root add arm is titled "Add section"', async () => {
    const { wrapper } = await openHeading({ mode: 'add', level: 2, parentId: null })
    expect(wrapper.get('h2').text()).toBe('Add section')
    // The add arm starts empty — no prefill.
    expect((nameInput(wrapper).element as HTMLInputElement).value).toBe('')
  })

  it('the child add arm interpolates the parent name: "Add sub-section under X"', async () => {
    const { wrapper } = await openHeading({
      mode: 'add',
      level: 3,
      parentId: 'h-1',
      parentName: 'General',
    })
    expect(wrapper.get('h2').text()).toBe('Add sub-section under General')
  })

  it('the rename arm is titled "Rename section" and prefills the field', async () => {
    const { wrapper } = await openHeading({
      mode: 'rename',
      headingId: 'h-1',
      initialName: 'Code comments',
    })
    expect(wrapper.get('h2').text()).toBe('Rename section')
    const input = nameInput(wrapper).element as HTMLInputElement
    expect(input.value).toBe('Code comments')
    // The demo's openHeadingDialog focus+select (the round-1 P3-5
    // prototype parity): renaming starts with the current name
    // SELECTED, so typing replaces it.
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe('Code comments'.length)
  })
})

describe('HeadingDialog — the §6.9 save-time name gate (D-341 reading 7)', () => {
  // The reachable invalid drafts — the ones a user's seat can
  // produce. A newline is deliberately absent: the DOM sanitizes
  // `input[type="text"]`'s value (happy-dom models the browser), so
  // no user input path reaches the verdict's one-line arm — the
  // check stays in the verdict as the demo's own defense, and a test
  // forcing it through would pin internals, not behavior.
  const invalidNames: readonly { readonly label: string; readonly name: string }[] = [
    { label: 'empty', name: '' },
    { label: 'whitespace only', name: '   ' },
    { label: '201 characters', name: 'a'.repeat(201) },
  ]

  for (const { label, name } of invalidNames) {
    it(`refuses a ${label} name inline and sends nothing`, async () => {
      const spy = vi.spyOn(ipc.commands, 'headingCreate')
      const { wrapper } = await openHeading({ mode: 'add', level: 2, parentId: null })
      await nameInput(wrapper).setValue(name)
      const save = buttonByText(wrapper, 'Save')
      expect(save).toBeDefined()
      ;(save!.element as HTMLButtonElement).click()
      await flushPromises()

      // The inline field error (the demo's single message), the
      // window stands, the wire untouched. The visible twin carries
      // the same message aria-hidden (D-492/T-571).
      expect(nameErrorText(wrapper)).toBe('Name is required — 1–200 characters, one line.')
      expect(nameErrorParagraph(wrapper).get('span[aria-hidden="true"]').text()).toBe(
        'Name is required — 1–200 characters, one line.',
      )
      expect(nameInput(wrapper).attributes('aria-invalid')).toBe('true')
      expect(wrapper.find('h2').exists()).toBe(true)
      expect(spy).not.toHaveBeenCalled()
    })
  }

  it('the error clears when the draft is edited (a refusal describes a send)', async () => {
    const { wrapper } = await openHeading({ mode: 'add', level: 2, parentId: null })
    await nameInput(wrapper).setValue('   ')
    ;(buttonByText(wrapper, 'Save')!.element as HTMLButtonElement).click()
    await flushPromises()
    expect(nameErrorParagraph(wrapper).exists()).toBe(true)

    await nameInput(wrapper).setValue('General')
    expect(nameErrorParagraph(wrapper).exists()).toBe(false)
    expect(nameInput(wrapper).attributes('aria-invalid')).toBe('false')
  })
})

describe('HeadingDialog — the add arm sends heading_create over the REAL mock', () => {
  it('the root arm sends (name, 2, null) and closes on the reload — the row lands at the table end', async () => {
    seedWorld([
      headingRow('h-1', 1, 2, 'General'),
      instructionRow('a-1', 2, 'Alpha'),
      headingRow('h-2', 3, 2, 'Ops'),
    ])
    const spy = vi.spyOn(ipc.commands, 'headingCreate')
    const { wrapper, store, dialog } = await openHeading({
      mode: 'add',
      level: 2,
      parentId: null,
    })

    await nameInput(wrapper).setValue('  New root  ')
    ;(buttonByText(wrapper, 'Save')!.element as HTMLButtonElement).click()
    await settleUntil(() => treeShape(store).includes('heading:New root'))

    // The send carried the payload's level and the root null; the
    // name went AS TYPED (the backend trims — D-296 reading 3; the
    // stored title arrives trimmed through the reload).
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual(['  New root  ', 2, null])
    // The reload re-trued the tree: the created root sits at the
    // table END (the mock's own placement).
    expect(treeShape(store)).toEqual([
      'heading:General',
      'instruction:Alpha',
      'heading:Ops',
      'heading:New root',
    ])
    // The window closed behind the send.
    expect(dialog.result).toBe('save')
    expect(wrapper.find('h2').exists()).toBe(false)
  })

  it('the child arm sends the payload level and parent id — the row lands at the parent branch end', async () => {
    const h2 = 'h-2'
    seedWorld([
      headingRow('h-1', 1, 2, 'General'),
      instructionRow('a-1', 2, 'Alpha'),
      headingRow(h2, 3, 3, 'Nested'),
      instructionRow('a-2', 4, 'Beta'),
      headingRow('h-3', 5, 2, 'Ops'),
    ])
    const spy = vi.spyOn(ipc.commands, 'headingCreate')
    const { wrapper, store, dialog } = await openHeading({
      mode: 'add',
      level: 4,
      parentId: h2,
      parentName: 'Nested',
    })

    await nameInput(wrapper).setValue('Deep')
    ;(buttonByText(wrapper, 'Save')!.element as HTMLButtonElement).click()
    await settleUntil(() => treeShape(store).includes('heading:Deep'))

    expect(spy.mock.calls[0]).toEqual(['Deep', 4, h2])
    // The created heading sits at the parent branch's END (after
    // Beta, before the next level-≤3 heading Ops — the mock's ALG-060
    // placement).
    expect(treeShape(store)).toEqual([
      'heading:General',
      'instruction:Alpha',
      'heading:Nested',
      'instruction:Beta',
      'heading:Deep',
      'heading:Ops',
    ])
    expect(dialog.result).toBe('save')
  })

  it('a refusal naming no dialog field keeps the window open over the UI-011 region', async () => {
    seedWorld([headingRow('h-1', 1, 2, 'General')])
    const { wrapper, dialog } = await openHeading({
      // The payload's level rides the send verbatim; 7 is outside the
      // domain's 2–6 (a wiring bug's shape — the owner derives
      // level + 1 under the level-6 disable) — the mock refuses with
      // the typed E_VALIDATION naming `level`, which maps to no
      // dialog field.
      mode: 'add',
      level: 7,
      parentId: null,
    })
    const store = useLibraryStore()
    const before = JSON.stringify(store.rows)

    await nameInput(wrapper).setValue('Bad level')
    ;(buttonByText(wrapper, 'Save')!.element as HTMLButtonElement).click()
    await flushPromises()
    await flushPromises()

    // The window stands; the region renders the envelope; nothing
    // stored.
    expect(wrapper.find('h2').exists()).toBe(true)
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
    expect(JSON.stringify(store.rows)).toBe(before)
    expect(dialog.result).toBe(null)
  })

  it('the cancel button closes with cancel and sends nothing', async () => {
    const spy = vi.spyOn(ipc.commands, 'headingCreate')
    const { wrapper, dialog } = await openHeading({ mode: 'add', level: 2, parentId: null })
    await nameInput(wrapper).setValue('Never sent')
    ;(buttonByText(wrapper, 'Cancel')!.element as HTMLButtonElement).click()
    await flushPromises()

    expect(spy).not.toHaveBeenCalled()
    expect(dialog.result).toBe('cancel')
    expect(wrapper.find('h2').exists()).toBe(false)
  })

  it('Enter in the name field saves (the demo implicit-submit hazard note)', async () => {
    seedWorld([headingRow('h-1', 1, 2, 'General')])
    const spy = vi.spyOn(ipc.commands, 'headingCreate')
    const { wrapper, store } = await openHeading({ mode: 'add', level: 2, parentId: null })
    const input = nameInput(wrapper)
    await input.setValue('Enter child')
    input.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await settleUntil(() => treeShape(store).includes('heading:Enter child'))
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual(['Enter child', 2, null])
  })
})

describe('HeadingDialog — the rename arm sends heading_update over the REAL mock', () => {
  it('the confirmed rename sends { mode: rename, value } with exactly the payload id — the fold lands', async () => {
    seedWorld([
      headingRow('h-1', 1, 2, 'General'),
      instructionRow('a-1', 2, 'Alpha'),
      headingRow('h-2', 3, 2, 'Ops'),
    ])
    const spy = vi.spyOn(ipc.commands, 'headingUpdate')
    const { wrapper, store, dialog } = await openHeading({
      mode: 'rename',
      headingId: 'h-1',
      initialName: 'General',
    })

    await nameInput(wrapper).setValue('Renamed')
    ;(buttonByText(wrapper, 'Save')!.element as HTMLButtonElement).click()
    await settleUntil(() => treeShape(store).includes('heading:Renamed'))

    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual(['h-1', { mode: 'rename', value: 'Renamed' }])
    // The fold landed AT POSITION: the row's title changed, the
    // order and the neighbours untouched.
    expect(treeShape(store)).toEqual(['heading:Renamed', 'instruction:Alpha', 'heading:Ops'])
    expect(dialog.result).toBe('save')
    expect(wrapper.find('h2').exists()).toBe(false)
  })

  it('the verified no-op (the same name) folds harmlessly and closes', async () => {
    seedWorld([headingRow('h-1', 1, 2, 'General')])
    const spy = vi.spyOn(ipc.commands, 'headingUpdate')
    const { wrapper, store, dialog } = await openHeading({
      mode: 'rename',
      headingId: 'h-1',
      initialName: 'General',
    })
    const before = JSON.stringify(store.rows)

    await nameInput(wrapper).setValue('General')
    ;(buttonByText(wrapper, 'Save')!.element as HTMLButtonElement).click()
    await settleUntil(() => dialog.result === 'save')

    // D-188's no-op: the wire wrote nothing (the record is
    // unchanged); the fold re-trued the same title.
    expect(spy).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(store.rows)).toBe(before)
    expect(wrapper.find('h2').exists()).toBe(false)
  })

  it('a wire refusal naming `name` maps to the inline field error — the window stays open', async () => {
    seedWorld([headingRow('h-1', 1, 2, 'General')])
    // The stated world: the field refuses on the wire while the
    // client gate passes it (a stale race's shape — e.g. the stored
    // rule moved under the open window). The client name is valid;
    // the send refuses with the typed E_VALIDATION naming `name`.
    const spy = vi.spyOn(ipc.commands, 'headingUpdate').mockRejectedValue(
      mockAppError('E_VALIDATION', 'errors.validation', {
        field: 'name',
        reason: 'the stored rule refused',
      }),
    )
    const { wrapper, dialog } = await openHeading({
      mode: 'rename',
      headingId: 'h-1',
      initialName: 'General',
    })
    const store = useLibraryStore()
    const before = JSON.stringify(store.rows)

    await nameInput(wrapper).setValue('Valid but refused')
    ;(buttonByText(wrapper, 'Save')!.element as HTMLButtonElement).click()
    await flushPromises()
    await flushPromises()

    expect(spy).toHaveBeenCalledTimes(1)
    expect(nameErrorParagraph(wrapper).exists()).toBe(true)
    expect(wrapper.find('h2').exists()).toBe(true)
    expect(JSON.stringify(store.rows)).toBe(before)
    expect(dialog.result).toBe(null)
  })

  it('the saving latch: a second Save while the send is in flight sends once, and the region rests (the round-1 P3-6)', async () => {
    seedWorld([headingRow('h-1', 1, 2, 'General')])
    // The wire held open: the create command never resolves until the
    // test releases it — the latch window is real, not a race. The
    // holder object defeats TS's control-flow narrowing over the
    // closure-written cell.
    const latch: { release: (() => void) | null } = { release: null }
    const gate = new Promise<void>((resolve) => {
      latch.release = resolve
    })
    const spy = vi
      .spyOn(ipc.commands, 'headingCreate')
      .mockImplementation(() =>
        gate.then(() => ({}) as Awaited<ReturnType<typeof ipc.commands.headingCreate>>),
      )
    const { wrapper } = await openHeading({ mode: 'add', level: 2, parentId: null })

    await nameInput(wrapper).setValue('Latched')
    const save = buttonByText(wrapper, 'Save')!
    ;(save.element as HTMLButtonElement).click()
    await flushPromises()

    // In flight: the second click must not re-send; the region rests
    // (rule 7's one guarded region). SINCE T-507/D-447 the rest is
    // the ANNOUNCED state, never the native disable: the input is
    // `readonly` (its focusability survives the Enter-save flip —
    // the reason the freeze moved), the buttons report
    // `aria-disabled` with the `disabled` property false — the
    // focusability fact per HTML (happy-dom does not simulate the
    // browser's focus drop, so the property/attribute pair is the
    // oracle where the platform defines it).
    ;(save.element as HTMLButtonElement).click()
    await flushPromises()
    expect(spy).toHaveBeenCalledTimes(1)
    const name = nameInput(wrapper).element as HTMLInputElement
    expect(name.disabled).toBe(false)
    expect(name.readOnly).toBe(true)
    expect(nameInput(wrapper).attributes('aria-disabled')).toBe('true')
    expect((save.element as HTMLButtonElement).disabled).toBe(false)
    expect(save.element.getAttribute('aria-disabled')).toBe('true')
    expect(save.classes('btn-resting')).toBe(true)
    const cancelButton = buttonByText(wrapper, 'Cancel')!
    expect(cancelButton.classes('btn-resting')).toBe(true)
    expect((cancelButton.element as HTMLButtonElement).disabled).toBe(false)
    expect(cancelButton.element.getAttribute('aria-disabled')).toBe('true')
    // The guard pin: a forced Cancel during the held flight closes
    // nothing (the closeFromCancel guard is the block the
    // announcement cannot carry).
    cancelButton.element.click()
    await flushPromises()
    expect(spy).toHaveBeenCalledTimes(1)
    expect(wrapper.find('h2').exists()).toBe(true)

    // The release lands the send's outcome; the window closes with
    // 'save' exactly once.
    if (latch.release !== null) latch.release()
    await flushPromises()
    await flushPromises()
    expect(spy).toHaveBeenCalledTimes(1)
    expect(wrapper.find('h2').exists()).toBe(false)
  })

  it('the dialog anchors at the document root (T-549/D-485): body holds it, the mount wrapper does not', async () => {
    const dialog = useDialog<HeadingPayload, HeadingResult>()
    dialog.show({ mode: 'add', level: 2, parentId: null })
    // UNSTUBBED: the real teleport is the behavior under pin here.
    const wrapper = mount(HeadingHost, {
      props: { dialog },
      global: { plugins: [i18n] },
      attachTo: document.body,
    })
    mounted.push(wrapper)
    await flushPromises()

    const el = document.querySelector('body > dialog[open]')
    expect(el).not.toBeNull()
    expect(wrapper.element.contains(el)).toBe(false)
    expect(el!.querySelector('h2')?.textContent).toBe('Add section')
  })

  it('a refused save lifts the rest with the window standing (the settle pin)', async () => {
    // The close-on-success arm's window is GONE at settle, so the
    // rest's lift is observable only over a refusal: the gate rejects
    // the envelope on release, the refusal renders and the window
    // stands — the announcement and the dim class gone, the property
    // false, the freeze lifted.
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.spyOn(ipc.commands, 'headingCreate').mockImplementation(() =>
      gate.then(() => {
        throw mockAppError('E_DB_LOCKED', 'errors.db_locked')
      }),
    )
    const { wrapper } = await openHeading({ mode: 'add', level: 2, parentId: null })
    await nameInput(wrapper).setValue('Refused')
    const save = buttonByText(wrapper, 'Save')!
    ;(save.element as HTMLButtonElement).click()
    await flushPromises()
    release()
    // Three drains: the refusal's state flip crosses the T-549/D-485
    // harness's extra render layer (one more component tick than the
    // direct mount this pin rode before).
    await flushPromises()
    await flushPromises()
    await flushPromises()
    expect(wrapper.find('h2').exists()).toBe(true)
    // The rest lifted on the SAME element (TeleportStub keeps the
    // subtree mounted across the refusal's re-render — review r1 P2-2).
    expect((save.element as HTMLButtonElement).disabled).toBe(false)
    expect(save.element.getAttribute('aria-disabled')).toBeNull()
    expect(save.classes('btn-resting')).toBe(false)
    const name = nameInput(wrapper).element as HTMLInputElement
    expect(name.readOnly).toBe(false)
    expect(name.getAttribute('aria-disabled')).toBeNull()
  })
})

describe('HeadingDialog parity pairs (D-492, T-571)', () => {
  it('the standing hint names itself through the pair', async () => {
    // Bare block text exposes empty on the WebKitGTK bridge (D-485
    // fact 3): the hint line names itself through the visually-hidden
    // span; the visible twin is aria-hidden so a healthy engine reads
    // it once. A mutant stripping the span (or un-hiding the twin)
    // goes red here.
    const { wrapper } = await openHeading({ mode: 'add', level: 2, parentId: null })
    const hint = wrapper.get('p.ps-hint')
    // The name span must stay visible to AT (review r1 P3-1).
    expect(hint.get('.visually-hidden').attributes('aria-hidden')).toBeUndefined()
    expect(hint.get('.visually-hidden').text()).toBe('Name: 1–200 characters, one line.')
    expect(hint.get('span[aria-hidden="true"]').text()).toBe('Name: 1–200 characters, one line.')
  })
})
