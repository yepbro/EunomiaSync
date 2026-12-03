// The matrix actions owner's spec (T-153). The object's contract is its
// SHAPE (one typed object, four sections, ids in the signatures) and
// its LOUDNESS (every unwired action throws — a call reaching a stub is
// a wiring bug, never an inert click). The shape pin fails both ways:
// a dropped action reddens the keys pin, an added one reddens it too,
// so the surface can only grow by editing this contract consciously.
// The behaviors are their cards' (T-170…T-188 and the dialog/IPC
// follow-ups); this card lands the plumbing the review mandated.
//
// The mount pattern is useDialogs.spec.ts's (T-149): a harness that
// creates and provides the owner and EXPOSES it, a probe that injects.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h, provide } from 'vue'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import {
  createMatrixActions,
  injectMatrixActions,
  matrixActionsKey,
  type MatrixActions,
} from './actions'
import { useLibraryStore } from '../library/store'
import { useProjectsStore } from '../projects/store'
import { ipc } from '../../ipc'
import { mockAppError } from '../../ipc/mock/errors'
import { mockState, resetMockState } from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'
import type { AppDialogs } from '../../components/ui/app-dialogs'
import { createMatrixWarnFilter } from '../../components/matrix/warn-filter'
import type { Dialogs } from '../../components/ui/useDialogs'

const mounted: VueWrapper[] = []

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

const Harness = defineComponent({
  setup(_, { expose }) {
    const actions = createMatrixActions()
    provide(matrixActionsKey, actions)
    expose({ actions })
    return {}
  },
  template: '<div class="harness"><slot /></div>',
})

const seen: MatrixActions[] = []

const InjectingProbe = defineComponent({
  setup() {
    seen.push(injectMatrixActions())
    return () => h('span', 'probe')
  },
})

const OrphanProbe = defineComponent({
  setup() {
    injectMatrixActions()
    return () => h('span', 'orphan')
  },
})

/** The declared action names per section — the contract's own listing. */
const SECTIONS: Record<keyof MatrixActions, readonly string[]> = {
  cell: [
    'openVariants',
    'assignVariant',
    'removeAssignment',
    'openCustomEditor',
    'clearCustomText',
  ],
  row: ['openEditor', 'hide', 'restore', 'move', 'assignToProjects'],
  heading: ['deleteHeading', 'changeLevel', 'shiftBranch', 'move'],
  header: [
    'openSettings',
    'previewFile',
    'assignAllVisible',
    'clearColumn',
    'move',
    'moveTo',
    'locate',
    'archive',
  ],
}

/** The actions whose behavior cards landed (T-173's toggle pair, D-314;
 *  T-184's column bulk pair, D-324; T-182's row hide/restore pair,
 *  D-334; T-196's heading delete, D-341; T-197's heading level
 *  commands; T-188's custom-text clear, D-355; T-177's header D-09
 *  pair, D-360; T-198's rows' drag move pair, D-398; T-478's header
 *  preview seam, D-384's recorded follow-up) — live sends, no
 *  longer stubs; the loudness walk skips them. The keys are
 *  SECTION-SCOPED (`section.action`): action names are NOT unique
 *  across sections since T-198 — `move` names header.move's column
 *  reorder AND row.move/heading.move's items_move pair — so the flat
 *  name set would silently skip the new pair (the round-1 P2-2; a
 *  scoped key skips exactly the one method it names).
 *  `openCustomEditor` stays IN the walk deliberately (T-188):
 *  its no-provider throw carries the same path prefix, so the walk
 *  stays green while still pinning the loudness rule at both layers —
 *  wired, it throws only outside the dialogs provider. `openEditor`
 *  stays IN the walk for the same reason (T-187 — the same dialogs
 *  provider posture; its wiring pins live in the T-187 describe).
 *  `previewFile` joins them (T-478 — the same dialogs provider
 *  posture; its seam pins live in the header's preview describe).
 *  `openSettings` joins them (T-511 — the shell settings-opener
 *  posture; its seam pins live in the header's settings describe).
 */
const WIRED_ACTIONS: ReadonlySet<string> = new Set([
  'cell.assignVariant',
  'cell.removeAssignment',
  'cell.clearCustomText',
  'row.hide',
  'row.restore',
  'row.move',
  'heading.deleteHeading',
  'heading.changeLevel',
  'heading.shiftBranch',
  'heading.move',
  'header.assignAllVisible',
  'header.clearColumn',
  'header.locate',
  'header.archive',
  'header.move',
  'header.moveTo',
])

describe('createMatrixActions (the shape)', () => {
  it('exposes exactly the four sections — cell, row, heading, header', () => {
    const actions = createMatrixActions()
    expect(Object.keys(actions).sort()).toEqual(['cell', 'header', 'heading', 'row'])
  })

  it('exposes exactly the declared actions per section — no more, no fewer', () => {
    const actions = createMatrixActions()
    for (const section of Object.keys(SECTIONS) as (keyof MatrixActions)[]) {
      expect(Object.keys(actions[section]).sort()).toEqual([...SECTIONS[section]].sort())
    }
  })

  it('every unwired action throws, naming its path — the loudness contract', () => {
    const actions = createMatrixActions()
    for (const section of Object.keys(SECTIONS) as (keyof MatrixActions)[]) {
      for (const action of SECTIONS[section]) {
        if (WIRED_ACTIONS.has(`${section}.${action}`)) continue
        const method = actions[section][action as keyof (typeof actions)[typeof section]]
        expect(() => (method as (...args: unknown[]) => void)(idArgs(section, action))).toThrow(
          `MatrixActions.${section}.${action}`,
        )
      }
    }
  })

  it('the wired toggle pair no longer throws — their behavior card landed (T-173)', () => {
    // Pin the skip list against drift: a wired action that regresses to
    // a stub, or a stub added under these names, must redden here.
    setActivePinia(createPinia())
    const actions = createMatrixActions()
    expect(() => actions.cell.assignVariant('instruction-1', 'project-1', null)).not.toThrow()
    expect(() => actions.cell.removeAssignment('instruction-1', 'project-1')).not.toThrow()
  })
})

// ---------------------------------------------------------------------------
// The toggle pair's wiring (T-173, D-314 reading 2): the actions address
// rows and columns in (instructionId, projectId) order, the store takes
// (projectId, instructionId, …) — the deliberate swap rides these pins,
// never a caller's memory. The store resolves lazily at fire time, so
// the owner still CREATES bare (the shape tests above run pinia-less).
// ---------------------------------------------------------------------------

describe('the wired cell actions send through the library store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('assignVariant → setAssignment(projectId, instructionId, enabled: true, variantId)', () => {
    const store = useLibraryStore()
    const spy = vi.spyOn(store, 'setAssignment').mockResolvedValue({ ok: true })
    const actions = createMatrixActions()
    actions.cell.assignVariant('instruction-1', 'project-1', 'variant-9')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy).toHaveBeenCalledWith('project-1', 'instruction-1', true, 'variant-9')
  })

  it('assignVariant(null) carries the wire null — the active-main selector', () => {
    const store = useLibraryStore()
    const spy = vi.spyOn(store, 'setAssignment').mockResolvedValue({ ok: true })
    const actions = createMatrixActions()
    actions.cell.assignVariant('instruction-1', 'project-1', null)
    expect(spy).toHaveBeenCalledWith('project-1', 'instruction-1', true, null)
  })

  it('removeAssignment → setAssignment(projectId, instructionId, enabled: false, null)', () => {
    const store = useLibraryStore()
    const spy = vi.spyOn(store, 'setAssignment').mockResolvedValue({ ok: true })
    const actions = createMatrixActions()
    actions.cell.removeAssignment('instruction-1', 'project-1')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy).toHaveBeenCalledWith('project-1', 'instruction-1', false, null)
  })
})

// ---------------------------------------------------------------------------
// The column bulk pair's wiring (T-184, D-324 reading 5): the caller
// derives the AFFECTED ids (the visible, custom-free set — MAIN-007),
// the action sends `assignments_bulk` for ONE column — enabled true
// with the wire's null active-main selector (never a variant id, which
// the multi-row bulk refuses), enabled false clearing the
// variant-backed cells. The ids keep the caller's order.
// ---------------------------------------------------------------------------

describe('the wired header bulk actions send through the library store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('assignAllVisible → assignmentsBulk(ids, [projectId], enabled: true, null)', () => {
    const store = useLibraryStore()
    const spy = vi.spyOn(store, 'assignmentsBulk').mockResolvedValue({
      ok: true,
      result: { changed: 2, alreadyAssigned: [] },
    })
    const actions = createMatrixActions()
    const ids = ['instruction-1', 'instruction-2']
    void actions.header.assignAllVisible('project-1', ids)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([ids, ['project-1'], true, null])
  })

  it('clearColumn → assignmentsBulk(ids, [projectId], enabled: false, null)', () => {
    const store = useLibraryStore()
    const spy = vi.spyOn(store, 'assignmentsBulk').mockResolvedValue({
      ok: true,
      result: { changed: 1, alreadyAssigned: [] },
    })
    const actions = createMatrixActions()
    const ids = ['instruction-2', 'instruction-1']
    void actions.header.clearColumn('project-1', ids)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual([ids, ['project-1'], false, null])
  })

  it('the caller ids ride the send as-is — same order, same values', () => {
    const store = useLibraryStore()
    const spy = vi.spyOn(store, 'assignmentsBulk').mockResolvedValue({
      ok: true,
      result: { changed: 0, alreadyAssigned: [] },
    })
    const actions = createMatrixActions()
    void actions.header.assignAllVisible('project-1', ['instruction-1'])
    expect(spy.mock.calls[0]?.[0]).toEqual(['instruction-1'])
  })

  it('the pair no longer throws — their behavior card landed (T-184)', () => {
    // Pin the skip list against drift: a wired action that regresses
    // to a stub, or a stub added under these names, must redden here.
    setActivePinia(createPinia())
    const store = useLibraryStore()
    vi.spyOn(store, 'assignmentsBulk').mockResolvedValue({
      ok: true,
      result: { changed: 0, alreadyAssigned: [] },
    })
    const actions = createMatrixActions()
    expect(() => actions.header.assignAllVisible('project-1', [])).not.toThrow()
    expect(() => actions.header.clearColumn('project-1', [])).not.toThrow()
  })
})

// ---------------------------------------------------------------------------
// The cell custom pair's wiring (T-188, D-355 reading 3): the editor
// entry opens the app-level `library.editor` dialog's custom mode
// through the dialogs owner `createMatrixActions` takes (the payload
// built from the ids — the project name from the projects store, no
// customText: the store serves no custom text, the prefill is
// T-357's); the confirmed delete sends `assignment_set_custom`'s
// clear arm (content null — the wire assigns the active main back).
// The store resolves lazily at fire time, so the owner still CREATES
// bare and the no-provider editor call is the loud wiring throw.
// ---------------------------------------------------------------------------

/** A small served world: enough rows for one instruction-project
 *  pair (the payload pin's names come from the first row/column). */
const CUSTOM_PROFILE: FixtureProfile = {
  seed: 22,
  projects: 3,
  instructions: 2,
  headings: 1,
  assignments: 0,
  archivedProjects: 0,
  variantsPerInstruction: 2,
  exclusions: 0,
}

/** A fake dialogs owner — only `open` rides the MatrixDialogOpener
 *  contract; the recorded calls are the pin's observables. */
function fakeDialogs(): Dialogs<AppDialogs> & { open: ReturnType<typeof vi.fn> } {
  const open = vi.fn(() => Promise.resolve('save' as const))
  return { open, current: { value: [] } } as unknown as Dialogs<AppDialogs> & {
    open: ReturnType<typeof vi.fn>
  }
}

describe('the wired cell custom pair (T-188, D-355 reading 3)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('clearCustomText → setAssignmentCustom(projectId, instructionId, null, null) — the clear arm', () => {
    const store = useLibraryStore()
    const spy = vi.spyOn(store, 'setAssignmentCustom').mockResolvedValue({ ok: true })
    const actions = createMatrixActions()
    void actions.cell.clearCustomText('instruction-1', 'project-1')
    expect(spy).toHaveBeenCalledTimes(1)
    // The deliberate swap rides the pin, never a caller's memory (the
    // D-314 reading-2 order posture): the action takes (instructionId,
    // projectId), the store (projectId, instructionId).
    expect(spy.mock.calls[0]).toEqual(['project-1', 'instruction-1', null, null])
  })

  it('clearCustomText never rejects on a wire refusal — the WriteOutcome quiet posture', async () => {
    const store = useLibraryStore()
    vi.spyOn(store, 'setAssignmentCustom').mockResolvedValue({
      ok: false,
      error: { code: 'E_VALIDATION', message_key: 'errors.validation', params: {}, details: null },
    })
    const actions = createMatrixActions()
    await expect(
      actions.cell.clearCustomText('instruction-1', 'project-1'),
    ).resolves.toBeUndefined()
  })

  it('openCustomEditor opens library.editor in the custom mode — the payload carries the ids and the served project name', async () => {
    resetMockState(CUSTOM_PROFILE)
    const projects = useProjectsStore()
    await projects.load()
    const state = mockState()
    const project = state.projects.find((candidate) => candidate.state === 'active')!
    const dialogs = fakeDialogs()
    const wired = createMatrixActions(dialogs)
    void wired.cell.openCustomEditor('instruction-9', project.id)
    expect(dialogs.open).toHaveBeenCalledTimes(1)
    expect(dialogs.open).toHaveBeenCalledWith('library.editor', {
      instructionId: 'instruction-9',
      projectId: project.id,
      mode: 'custom',
      projectName: project.name,
    })
  })

  it('openCustomEditor without the dialogs owner is a loud wiring throw', () => {
    const actions = createMatrixActions()
    expect(() => actions.cell.openCustomEditor('instruction-1', 'project-1')).toThrow(
      'MatrixActions.cell.openCustomEditor outside the app dialogs provider',
    )
  })

  it('openCustomEditor against an unloaded projects store is a loud wiring throw', () => {
    resetMockState(CUSTOM_PROFILE)
    const actions = createMatrixActions(fakeDialogs())
    expect(() => actions.cell.openCustomEditor('instruction-1', 'project-1')).toThrow(
      'MatrixActions.cell.openCustomEditor: no project column has this id',
    )
  })

  it('the clear arm sits in the loudness walk skip list — the restored-stub drift pin (the D-341 form)', () => {
    // The drift pin: a restored clearCustomText stub reddens the
    // wiring test above (the spy would not be called); THIS pin names
    // the walk contract its comment describes — the clear arm must
    // stay in the wired set the loudness walk skips, or the walk
    // throws at it again. (The provider-throw arm is the previous
    // test's own — not duplicated here, the round-1 P3-6 disposition;
    // the constant self-check is the landed D-341 idiom.)
    expect(WIRED_ACTIONS.has('cell.clearCustomText')).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// The row editor entry's wiring (T-187, MAIN-006): the pencil opens the
// app-level `library.editor` dialog's instruction mode through the
// dialogs owner `createMatrixActions` takes — the payload carries the
// instruction id alone (the row comes from the library store, the
// dialog's own contract; no project and no custom facts ride an
// instruction-mode open). Fire-and-forget; the openCustomEditor
// comment's provider posture applies verbatim — bare creation stays
// possible, a call without the owner is the loud wiring throw (which
// is also why `openEditor` stays IN the loudness walk: the bare throw
// names the same path prefix).
// ---------------------------------------------------------------------------

describe('the wired row editor entry (T-187, MAIN-006)', () => {
  it('openEditor opens library.editor in the instruction mode — the payload carries the id alone', () => {
    const dialogs = fakeDialogs()
    const wired = createMatrixActions(dialogs)
    wired.row.openEditor('instruction-9')
    expect(dialogs.open).toHaveBeenCalledTimes(1)
    expect(dialogs.open).toHaveBeenCalledWith('library.editor', {
      instructionId: 'instruction-9',
      mode: 'instruction',
    })
  })

  it('openEditor without the dialogs owner is a loud wiring throw', () => {
    const actions = createMatrixActions()
    expect(() => actions.row.openEditor('instruction-1')).toThrow(
      'MatrixActions.row.openEditor outside the app dialogs provider',
    )
  })
})

// ---------------------------------------------------------------------------
// The header D-09 pair's wiring (T-177, D-360 readings 3–4): locate is
// the add flow's mirror — the pick (`dialog_pick_folder` through the
// store's seam), then the `project_relink` send with the picked path
// verbatim; the cancel null sends nothing, and a refused pick records
// the envelope without rejecting. Archive is the CONFIRMED send (the
// UI-010 typed-name ask lives at the header fragment — the D-334
// posture). The store resolves lazily at fire time, so the owner still
// CREATES bare; the sends never reject (the quiet posture — the store
// answers WriteOutcome and records the region envelope).
// ---------------------------------------------------------------------------

describe('the wired header D-09 pair (T-177, D-360) sends through the projects store', () => {
  /** Swaps the pick for the duration of one test (the
   *  AddProjectFlow.spec pattern — ipc is a module singleton). */
  async function withPick(answer: () => Promise<string | null>, run: () => Promise<void>) {
    const real = ipc.commands.dialogPickFolder
    ipc.commands.dialogPickFolder = answer
    try {
      await run()
    } finally {
      ipc.commands.dialogPickFolder = real
    }
  }

  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('locate picks a folder and sends relinkProject(projectId, picked) — the path rides verbatim', async () => {
    const store = useProjectsStore()
    const relink = vi.spyOn(store, 'relinkProject').mockResolvedValue({ ok: true })
    const actions = createMatrixActions()
    await withPick(
      () => Promise.resolve('/home/dev/repos/new-root'),
      () => actions.header.locate('project-1'),
    )
    expect(relink).toHaveBeenCalledTimes(1)
    expect(relink.mock.calls[0]).toEqual(['project-1', '/home/dev/repos/new-root'])
  })

  it('locate sends nothing on a cancelled pick (the wire null)', async () => {
    const store = useProjectsStore()
    const pick = vi.spyOn(store, 'pickProjectFolder')
    const relink = vi.spyOn(store, 'relinkProject')
    const actions = createMatrixActions()
    await withPick(
      () => Promise.resolve(null),
      () => actions.header.locate('project-1'),
    )
    expect(pick).toHaveBeenCalledTimes(1)
    expect(relink).not.toHaveBeenCalled()
    expect(store.writeError).toBeNull()
  })

  it('locate never rejects when the pick refuses — the envelope lands in the region', async () => {
    const store = useProjectsStore()
    const relink = vi.spyOn(store, 'relinkProject')
    const refusal = mockAppError('E_PROJECT_UNAVAILABLE', 'errors.project_unavailable')
    const actions = createMatrixActions()
    await withPick(
      () => Promise.reject(refusal),
      () => actions.header.locate('project-1'),
    )
    expect(relink).not.toHaveBeenCalled()
    expect(store.writeError).toStrictEqual(refusal)
  })

  it('archive sends archiveProject(projectId) — the confirmed send', async () => {
    const store = useProjectsStore()
    const archive = vi.spyOn(store, 'archiveProject').mockResolvedValue({ ok: true })
    const actions = createMatrixActions()
    await actions.header.archive('project-9')
    expect(archive).toHaveBeenCalledTimes(1)
    expect(archive.mock.calls[0]).toEqual(['project-9'])
  })

  it('the pair never rejects on a wire refusal — the WriteOutcome quiet posture', async () => {
    const store = useProjectsStore()
    const envelope = mockAppError('E_VALIDATION', 'errors.validation')
    vi.spyOn(store, 'archiveProject').mockResolvedValue({ ok: false, error: envelope })
    vi.spyOn(store, 'relinkProject').mockResolvedValue({ ok: false, error: envelope })
    const actions = createMatrixActions()
    await expect(actions.header.archive('project-1')).resolves.toBeUndefined()
    await withPick(
      () => Promise.resolve('/home/dev/repos/x'),
      () => actions.header.locate('project-1'),
    )
    expect(store.writeError).toBeNull()
  })

  it('the pair sits in the loudness walk skip list — the restored-stub drift pins (the D-341 form)', () => {
    // The drift pins: a restored locate/archive stub reddens the
    // wiring tests above (the spies would not be called); THESE pins
    // name the walk contract their comment describes — the pair must
    // stay in the wired set the loudness walk skips, or the walk
    // throws at them again. (The constant self-check is the landed
    // D-341 idiom.)
    expect(WIRED_ACTIONS.has('header.locate')).toBe(true)
    expect(WIRED_ACTIONS.has('header.archive')).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// The header column-order pair's wiring (T-179, D-366 readings 1–3):
// both surfaces compose the COMPLETE active list through
// reorderedActiveIds over the projects store's columns — the id list
// is the store's own (ALG-001 order), the boundary and stale-id arms
// answer null and send NOTHING — and the send delegates to
// reorderProjects verbatim. The derivation's own arms are
// table-tested in ../projects/reorder.spec; these pins bind the
// actions to the store call (the wiring, never a caller's memory).
// ---------------------------------------------------------------------------

describe('the wired header column-order pair (T-179, D-366) sends through the projects store', () => {
  /** A small served world for the order pins: three ACTIVE columns in
   *  ALG-001 order. The ids come from the REAL mock load — never
   *  invented (rule 3: the expectations build from the world's own
   *  facts), the same discipline the derivation pins in
   *  ../projects/reorder.spec keep with literals. */
  const MOVE_PROFILE: FixtureProfile = {
    seed: 23,
    projects: 3,
    instructions: 1,
    headings: 0,
    assignments: 0,
    archivedProjects: 0,
    variantsPerInstruction: 1,
    exclusions: 0,
  }

  beforeEach(() => {
    setActivePinia(createPinia())
  })

  async function servedIds(): Promise<string[]> {
    resetMockState(MOVE_PROFILE)
    const store = useProjectsStore()
    await store.load()
    return store.columns.map((column) => column.id)
  }

  it('move composes over the store columns: left swaps the left neighbor and sends the complete list', async () => {
    const store = useProjectsStore()
    const [first, second, third] = await servedIds()
    const reorder = vi.spyOn(store, 'reorderProjects').mockResolvedValue({ ok: true })
    const actions = createMatrixActions()
    void actions.header.move(second as string, 'left')
    expect(reorder).toHaveBeenCalledTimes(1)
    expect(reorder.mock.calls[0]).toEqual([[second, first, third]])
  })

  it('move right takes the next slot — the composed list rides verbatim', async () => {
    const store = useProjectsStore()
    const [first, second, third] = await servedIds()
    const reorder = vi.spyOn(store, 'reorderProjects').mockResolvedValue({ ok: true })
    const actions = createMatrixActions()
    void actions.header.move(second as string, 'right')
    expect(reorder).toHaveBeenCalledTimes(1)
    expect(reorder.mock.calls[0]).toEqual([[first, third, second]])
  })

  it('the boundary arms send nothing — the first column left, the last column right', async () => {
    const store = useProjectsStore()
    const [first, , third] = await servedIds()
    const reorder = vi.spyOn(store, 'reorderProjects')
    const actions = createMatrixActions()
    void actions.header.move(first as string, 'left')
    void actions.header.move(third as string, 'right')
    expect(reorder).not.toHaveBeenCalled()
  })

  it('a stale column id sends nothing — the derivation answers null', async () => {
    const store = useProjectsStore()
    await servedIds()
    const reorder = vi.spyOn(store, 'reorderProjects')
    const actions = createMatrixActions()
    void actions.header.move('gone', 'left')
    void actions.header.moveTo('gone', 'p1', 'before')
    expect(reorder).not.toHaveBeenCalled()
  })

  it('moveTo composes the placement — before the target inserts at its slot', async () => {
    const store = useProjectsStore()
    const [first, second, third] = await servedIds()
    const reorder = vi.spyOn(store, 'reorderProjects').mockResolvedValue({ ok: true })
    const actions = createMatrixActions()
    void actions.header.moveTo(first as string, third as string, 'before')
    expect(reorder).toHaveBeenCalledTimes(1)
    expect(reorder.mock.calls[0]).toEqual([[second, first, third]])
  })

  it("moveTo 'after' lands the dragged id in the target's next gap", async () => {
    const store = useProjectsStore()
    const [first, second, third] = await servedIds()
    const reorder = vi.spyOn(store, 'reorderProjects').mockResolvedValue({ ok: true })
    const actions = createMatrixActions()
    void actions.header.moveTo(first as string, second as string, 'after')
    expect(reorder).toHaveBeenCalledTimes(1)
    expect(reorder.mock.calls[0]).toEqual([[second, first, third]])
  })

  it('a self-placement sends nothing (both sides)', async () => {
    const store = useProjectsStore()
    const [first] = await servedIds()
    const reorder = vi.spyOn(store, 'reorderProjects')
    const actions = createMatrixActions()
    void actions.header.moveTo(first as string, first as string, 'before')
    void actions.header.moveTo(first as string, first as string, 'after')
    expect(reorder).not.toHaveBeenCalled()
  })

  it('the pair is fire-and-forget void — a refused write never rejects (the quiet posture)', async () => {
    const store = useProjectsStore()
    const [first, second] = await servedIds()
    const envelope = mockAppError('E_VALIDATION', 'errors.validation')
    vi.spyOn(store, 'reorderProjects').mockResolvedValue({ ok: false, error: envelope })
    const actions = createMatrixActions()
    expect(() => actions.header.move(second as string, 'left')).not.toThrow()
    expect(() => actions.header.moveTo(first as string, second as string, 'before')).not.toThrow()
  })

  it('the pair sits in the loudness walk skip list — the restored-stub drift pins (the D-341 form)', () => {
    // The drift pins: a restored move/moveTo stub reddens the wiring
    // tests above (the spy would not be called); THESE pins name the
    // walk contract their comment describes — the pair must stay in
    // the wired set the loudness walk skips, or the walk throws at
    // them again. (The constant self-check is the landed D-341
    // idiom.)
    expect(WIRED_ACTIONS.has('header.move')).toBe(true)
    expect(WIRED_ACTIONS.has('header.moveTo')).toBe(true)
  })
})

/** Dummy id arguments satisfying each signature (ids, never names). */
function idArgs(section: keyof MatrixActions, action: string): unknown[] {
  if (section === 'cell') {
    return action === 'assignVariant'
      ? ['instruction-1', 'project-1', 'variant-1']
      : ['instruction-1', 'project-1']
  }
  if (section === 'row') return ['instruction-1']
  // The heading section: the delete's one ask-time id; the level
  // commands' (id, new level) / (id, closed delta) shapes.
  if (section === 'heading') {
    return action === 'changeLevel'
      ? ['heading-1', 3]
      : action === 'shiftBranch'
        ? ['heading-1', -1]
        : ['heading-1']
  }
  // The header section: the bulk pair carries the affected instruction
  // ids beside the column's project id; the column-order pair is the
  // (projectId, direction) / (projectId, targetId, side) shapes; the
  // rest are single-id shapes.
  return action === 'move'
    ? ['project-1', 'left']
    : action === 'moveTo'
      ? ['project-1', 'project-2', 'before']
      : action === 'assignAllVisible' || action === 'clearColumn'
        ? ['project-1', ['instruction-1', 'instruction-2']]
        : ['project-1']
}

// ---------------------------------------------------------------------------
// The heading actions' wiring (T-196, D-341 reading 1; T-197's level
// commands): the row's confirmed delete sends `heading_delete` through
// the store — the id the ask-time snapshot rides as-is; the level
// commands send `heading_update`'s change_level/shift_branch
// operations (the (id, new level) / (id, closed delta) shapes, the
// values the row's disable computeds kept inside the wire's closed
// sets). The quiet outcome never rejects.
// ---------------------------------------------------------------------------

describe('the wired heading actions send through the library store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('deleteHeading → deleteHeading(headingId) — the id rides as-is', () => {
    const store = useLibraryStore()
    const spy = vi.spyOn(store, 'deleteHeading').mockResolvedValue({ ok: true })
    const actions = createMatrixActions()
    void actions.heading.deleteHeading('heading-9')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual(['heading-9'])
  })

  it('changeLevel → changeHeadingLevel(headingId, level) — the new level rides as-is', () => {
    const store = useLibraryStore()
    const spy = vi.spyOn(store, 'changeHeadingLevel').mockResolvedValue({ ok: true })
    const actions = createMatrixActions()
    void actions.heading.changeLevel('heading-9', 4)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual(['heading-9', 4])
  })

  it('shiftBranch → shiftHeadingBranch(headingId, delta) — the closed ±1 rides as-is', () => {
    const store = useLibraryStore()
    const spy = vi.spyOn(store, 'shiftHeadingBranch').mockResolvedValue({ ok: true })
    const actions = createMatrixActions()
    void actions.heading.shiftBranch('heading-9', 1)
    void actions.heading.shiftBranch('heading-8', -1)
    expect(spy).toHaveBeenCalledTimes(2)
    expect(spy.mock.calls[0]).toEqual(['heading-9', 1])
    expect(spy.mock.calls[1]).toEqual(['heading-8', -1])
  })

  it('the level commands never reject on a wire refusal — the WriteOutcome quiet posture', async () => {
    const store = useLibraryStore()
    const envelope = mockAppError('E_VALIDATION', 'errors.validation')
    vi.spyOn(store, 'changeHeadingLevel').mockResolvedValue({ ok: false, error: envelope })
    vi.spyOn(store, 'shiftHeadingBranch').mockResolvedValue({ ok: false, error: envelope })
    const actions = createMatrixActions()
    await expect(actions.heading.changeLevel('heading-1', 3)).resolves.toBeUndefined()
    await expect(actions.heading.shiftBranch('heading-1', -1)).resolves.toBeUndefined()
  })

  it('the sends sit in the loudness walk skip list — the restored-stub drift pins (the D-341 form)', () => {
    // The explicit skip-list membership pins (the round-1 P3-4's
    // chosen form): the wiring tests above already fail on a restored
    // stub (the spies would not be called); THESE pins name the
    // contract their comment describes — the three heading actions
    // must stay in the wired set the loudness walk skips, or the
    // walk throws at them again.
    expect(WIRED_ACTIONS.has('heading.deleteHeading')).toBe(true)
    expect(WIRED_ACTIONS.has('heading.changeLevel')).toBe(true)
    expect(WIRED_ACTIONS.has('heading.shiftBranch')).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// The rows' drag move pair (T-198, §7.10 items_move, D-398 reading 5):
// row.move/heading.move send through the store's moveItems — the
// semantic MoveTarget rides as-is, and the answer is the FULL
// WriteOutcome PASSED THROUGH (the one deviation from the family's
// fire-and-forget posture: the grid's drop dispatch shows the refusal,
// so this pair does not discard the envelope).
// ---------------------------------------------------------------------------

describe('the wired drag move pair sends through the library store (T-198)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('heading.move → moveItems(headingId, target) — the target rides as-is', async () => {
    const store = useLibraryStore()
    const outcome = { ok: true as const }
    const spy = vi.spyOn(store, 'moveItems').mockResolvedValue(outcome)
    const actions = createMatrixActions()
    await expect(actions.heading.move('heading-9', { mode: 'root' })).resolves.toBe(outcome)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual(['heading-9', { mode: 'root' }])
  })

  it('row.move → moveItems(instructionId, target) — the target rides as-is', async () => {
    const store = useLibraryStore()
    const outcome = { ok: true as const }
    const spy = vi.spyOn(store, 'moveItems').mockResolvedValue(outcome)
    const actions = createMatrixActions()
    await expect(
      actions.row.move('instruction-9', { mode: 'after_item', id: 'row-2' }),
    ).resolves.toBe(outcome)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual(['instruction-9', { mode: 'after_item', id: 'row-2' }])
  })

  it('the answer is the FULL WriteOutcome — a wire refusal is not discarded (the caller shows it)', async () => {
    const store = useLibraryStore()
    const envelope = mockAppError('E_VALIDATION', 'errors.validation')
    const refused = { ok: false as const, error: envelope }
    vi.spyOn(store, 'moveItems').mockResolvedValue(refused)
    const actions = createMatrixActions()
    await expect(actions.heading.move('heading-9', { mode: 'root' })).resolves.toBe(refused)
  })

  it('the pair sits in the section-scoped skip list — the restored-stub drift pins', () => {
    // Section-scoped keys (the round-1 P2-2): a flat 'move' pin would
    // be satisfied by header.move alone — the pair names its own
    // sections.
    expect(WIRED_ACTIONS.has('row.move')).toBe(true)
    expect(WIRED_ACTIONS.has('heading.move')).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// The matrix write family's region recording (T-434, D-439): the quiet
// store posture is UNTOUCHED (the sends still answer WriteOutcome,
// never reject) — the DISPLAY fact is new: each recorded send clears
// the store's `writeError` at its start (the D-360 rule) and records
// the contract-holding envelope on the refusal arm. A non-envelope
// rejection (a wiring bug, the null-error outcome) records nothing.
// The drag move pair is the deliberate NON-recorder (the caller shows
// its outcome through the grid's dragRefusal — D-398; recording would
// carry the same envelope into two arms). The outcomes ride SPIED
// store methods (the D-09 pair's battery shape above) — the recording
// is the actions layer's own observable behavior, not the store's.
// ---------------------------------------------------------------------------

describe('the matrix write family records its refusals for the region alert (D-439)', () => {
  /** A refused WriteOutcome with the envelope. */
  const refused = () => ({
    ok: false as const,
    error: mockAppError('E_VALIDATION', 'errors.validation'),
  })

  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('cell.assignVariant records the envelope and never rejects', async () => {
    const store = useLibraryStore()
    const envelope = refused().error
    vi.spyOn(store, 'setAssignment').mockResolvedValue({ ok: false, error: envelope })
    const actions = createMatrixActions()
    await expect(
      actions.cell.assignVariant('instruction-1', 'project-1', null),
    ).resolves.toBeUndefined()
    expect(store.writeError).toStrictEqual(envelope)
  })

  it('cell.removeAssignment records the envelope — the same surface', async () => {
    const store = useLibraryStore()
    const envelope = refused().error
    vi.spyOn(store, 'setAssignment').mockResolvedValue({ ok: false, error: envelope })
    const actions = createMatrixActions()
    await expect(
      actions.cell.removeAssignment('instruction-1', 'project-1'),
    ).resolves.toBeUndefined()
    expect(store.writeError).toStrictEqual(envelope)
  })

  it('cell.clearCustomText records the envelope — the confirmed-delete arm', async () => {
    const store = useLibraryStore()
    const envelope = refused().error
    vi.spyOn(store, 'setAssignmentCustom').mockResolvedValue({ ok: false, error: envelope })
    const actions = createMatrixActions()
    await expect(
      actions.cell.clearCustomText('instruction-1', 'project-1'),
    ).resolves.toBeUndefined()
    expect(store.writeError).toStrictEqual(envelope)
  })

  it('row.hide records the envelope — the hide/restore pair rides the same region', async () => {
    const store = useLibraryStore()
    const envelope = refused().error
    vi.spyOn(store, 'hideInstruction').mockResolvedValue({ ok: false, error: envelope })
    const actions = createMatrixActions()
    await expect(actions.row.hide('instruction-1')).resolves.toBeUndefined()
    expect(store.writeError).toStrictEqual(envelope)
  })

  it('row.restore records the envelope — the restore-into-taken-name arm surfaces', async () => {
    const store = useLibraryStore()
    const envelope = refused().error
    vi.spyOn(store, 'restoreInstruction').mockResolvedValue({ ok: false, error: envelope })
    const actions = createMatrixActions()
    await expect(actions.row.restore('instruction-1')).resolves.toBeUndefined()
    expect(store.writeError).toStrictEqual(envelope)
  })

  it('the heading trio records the envelope (delete, level, shift)', async () => {
    const store = useLibraryStore()
    const envelope = refused().error
    const refusedOutcome = { ok: false as const, error: envelope }
    vi.spyOn(store, 'deleteHeading').mockResolvedValue(refusedOutcome)
    vi.spyOn(store, 'changeHeadingLevel').mockResolvedValue(refusedOutcome)
    vi.spyOn(store, 'shiftHeadingBranch').mockResolvedValue(refusedOutcome)
    const actions = createMatrixActions()
    await expect(actions.heading.deleteHeading('heading-1')).resolves.toBeUndefined()
    expect(store.writeError).toStrictEqual(envelope)
    await expect(actions.heading.changeLevel('heading-1', 3)).resolves.toBeUndefined()
    expect(store.writeError).toStrictEqual(envelope)
    await expect(actions.heading.shiftBranch('heading-1', 1)).resolves.toBeUndefined()
    expect(store.writeError).toStrictEqual(envelope)
  })

  it('the header bulk pair records the envelope', async () => {
    const store = useLibraryStore()
    const envelope = refused().error
    vi.spyOn(store, 'assignmentsBulk').mockResolvedValue({ ok: false, error: envelope })
    const actions = createMatrixActions()
    await expect(
      actions.header.assignAllVisible('project-1', ['instruction-1']),
    ).resolves.toBeUndefined()
    expect(store.writeError).toStrictEqual(envelope)
    await expect(
      actions.header.clearColumn('project-1', ['instruction-1']),
    ).resolves.toBeUndefined()
    expect(store.writeError).toStrictEqual(envelope)
  })

  it('a successful send clears the standing refusal — the next attempt clears at its start', async () => {
    const store = useLibraryStore()
    const envelope = refused().error
    // The standing refusal from the previous attempt.
    vi.spyOn(store, 'setAssignment').mockResolvedValueOnce({ ok: false, error: envelope })
    const actions = createMatrixActions()
    await actions.cell.assignVariant('instruction-1', 'project-1', null)
    expect(store.writeError).toStrictEqual(envelope)
    // The next attempt (a success): the attempt's START clears the
    // previous error — observable before the answer settles.
    vi.spyOn(store, 'setAssignment').mockResolvedValueOnce({ ok: true })
    const pending = actions.cell.assignVariant('instruction-1', 'project-1', null)
    expect(store.writeError).toBeNull()
    await pending
    expect(store.writeError).toBeNull()
  })

  it('a non-envelope rejection records nothing and never rejects (a wiring bug, the null-error arm)', async () => {
    const store = useLibraryStore()
    vi.spyOn(store, 'hideInstruction').mockResolvedValue({ ok: false, error: null })
    const actions = createMatrixActions()
    await expect(actions.row.hide('instruction-1')).resolves.toBeUndefined()
    expect(store.writeError).toBeNull()
  })

  it('the drag move pair records NOTHING — the caller shows its refusal (D-398)', async () => {
    const store = useLibraryStore()
    const envelope = refused().error
    vi.spyOn(store, 'moveItems').mockResolvedValue({ ok: false, error: envelope })
    const actions = createMatrixActions()
    await actions.row.move('instruction-9', { mode: 'after_item', id: 'row-2' })
    await actions.heading.move('heading-9', { mode: 'root' })
    expect(store.writeError).toBeNull()
  })
})

describe('the typed InjectionKey (the T-149 idiom)', () => {
  it('provides ONE object: the injected instance IS the harness-created one', () => {
    seen.length = 0
    const wrapper = mount(Harness, { slots: { default: () => h(InjectingProbe) } })
    mounted.push(wrapper)
    expect(seen).toHaveLength(1)
    const exposed = (wrapper.vm as unknown as { actions: MatrixActions }).actions
    expect(seen[0]).toBe(exposed)
  })

  it('throws outside the provider scope — no silent second owner', () => {
    // The mount's warnings are the tested posture's by-products (the
    // D-336/T-443 targeted-filter reading): the inject not-found on
    // the deliberately missing provider, and the missing-template
    // notice the thrown setup leaves behind. The filter swallows
    // exactly those two and re-emits every other diagnostic loudly
    // (the shared mechanic, D-432).
    const orphanMountWarnings = createMatrixWarnFilter([
      'injection "Symbol(eunomia.matrix-actions)" not found',
      'Component is missing template or render function',
    ])
    expect(() =>
      mount(OrphanProbe, { global: { config: { warnHandler: orphanMountWarnings } } }),
    ).toThrow('outside the App-level matrix actions provider')
  })
})

describe('the wired header settings entry (T-511, PRJ-008 — the shell settings opener)', () => {
  it('without the opener the arm throws — the loudness rule (the provider posture)', () => {
    const actions = createMatrixActions()
    expect(() => actions.header.openSettings('project-1')).toThrow(
      'MatrixActions.header.openSettings outside the app settings opener',
    )
  })

  it('with the opener the arm delegates the served id — the shell owns the read-and-open', () => {
    const opened: string[] = []
    const actions = createMatrixActions(undefined, {
      open: (projectId) => void opened.push(projectId),
    })
    actions.header.openSettings('project-1')
    expect(opened).toEqual(['project-1'])
  })
})
