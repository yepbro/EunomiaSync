// The matrix family's UI-011 error region (T-434, D-439): the ONE
// house alert below the grid renders the family's refusal facts — the
// grid-local drag refusal (D-398's arm, kept) and the region fact the
// shell resolves (the recorded library writes, the library read, the
// projects read). The oracles are the visible facts: the alert mounts
// only while a fact stands (zero DOM cost at rest), the envelope's
// code is visible text (UI-011's "why"), the context line names the
// operation, the message cluster carries role=alert (the announce),
// the precedence chain follows D-439 reading 7, and each family's
// next attempt / successful read clears its own arm. The money pins
// run the REAL chain — a served row's restore click and the real
// actions' assignment send over the REAL mock IPC, the recording in
// the store's writeError the alert reads.
//
// The drag arm drives the mocked sortable's onEnd (the row-drag.spec
// stub: happy-dom cannot drive a real drag, and must not — the
// D-319/D-393 flake class stays out by construction); the
// level-bounds site needs no IPC (the pre-send composed envelope).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { computed, defineComponent, nextTick, provide, type PropType } from 'vue'
import MatrixGrid from './MatrixGrid.vue'
import { resolveMatrixRegionError } from './region-error'
import { i18n } from '../../i18n'
import { matrixUiKey, useMatrixUi } from '../../stores/matrix/ui'
import { createMatrixActions, matrixActionsKey } from '../../stores/matrix/actions'
import { useLibraryStore } from '../../stores/library/store'
import { useProjectsStore } from '../../stores/projects/store'
import { mockAppError } from '../../ipc/mock/errors'
import { mockState, resetMockState, type MockLibraryRow } from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'
import type { MatrixRow } from './tree'
import type { Project } from '../../stores/projects/types'
import type { LibraryRow } from '../../stores/library/types'

// The sortablejs stub (the factory's only import — the row-drag.spec
// stub verbatim): the constructed (el, options) pairs captured for
// the onEnd drive, the teardown counted.
const sortableState = vi.hoisted(() => ({
  constructed: [] as Array<{ el: HTMLElement; options: Record<string, unknown> }>,
  destroyed: 0,
}))

vi.mock('sortablejs', () => ({
  default: class SortableStub {
    constructor(el: HTMLElement, options: Record<string, unknown>) {
      sortableState.constructed.push({ el, options })
    }
    destroy(): void {
      sortableState.destroyed += 1
    }
  },
}))

const project = (name: string, label = 'EUNOMI'): Project => ({
  name,
  label,
  color: '#2563eb',
  description: '',
  path: `/srv/${name}`,
  origin: 'manual',
  scheme: 'A',
  baseFile: 'AGENTS.md',
  extraLocal: false,
  extraLocalPos: 'end',
  extraProject: false,
  extraProjectPos: 'end',
  syncedAt: '19 Nov 2026, 09:14 (UTC+3)',
  runs: 3,
  status: 'ok',
})

const PROJECTS = [project('p0'), project('p1')]

/** The fixture profile (the MatrixTreeRows eye battery's shape): two
 *  projects, two instructions, one heading — small worlds the money
 *  pins mutate. */
const PROFILE: FixtureProfile = {
  seed: 22,
  projects: 2,
  instructions: 2,
  headings: 1,
  assignments: 0,
  archivedProjects: 0,
  variantsPerInstruction: 1,
  exclusions: 0,
}

/** A small served tree: one root section, one instruction in it, one
 *  nested branch — deep enough for the ALG-062 bounds fixture below. */
const treeRows = (ids: Record<string, string | undefined> = {}): readonly MatrixRow[] => [
  { kind: 'heading', name: 'General', depth: 0, id: ids.h0 },
  {
    kind: 'instruction',
    name: 'Language',
    depth: 1,
    text: 'English.',
    hidden: false,
    variants: [],
    id: ids.instr,
  },
  { kind: 'heading', name: 'Target', depth: 1, id: ids.htarget },
  { kind: 'heading', name: 'Branch', depth: 1, id: ids.ha },
  { kind: 'heading', name: 'B1', depth: 2, id: ids.hb },
  { kind: 'heading', name: 'B2', depth: 3, id: ids.hc },
  { kind: 'heading', name: 'B3', depth: 4, id: ids.hd },
]

/** The bounds fixture's world (D-439 drag test): Target's own branch
 *  runs to depth 3 (General → T1 → T2 → Target), Branch's branch is
 *  depths 1–4 at the root level — dropping Branch INTO Target would
 *  align it to level 5 and push the bottom to level 8 (outside 2–6,
 *  the composed pre-send refusal). B1/B2/B3 are Branch's OWN subtree
 *  (dropping onto them is the self-drop arm — the resurface pin). */
const dragWorldRows = (ids: Record<string, string>): readonly MatrixRow[] => [
  { kind: 'heading', name: 'General', depth: 0, id: ids.g },
  {
    kind: 'instruction',
    name: 'Language',
    depth: 1,
    text: 'English.',
    hidden: false,
    variants: [],
  },
  { kind: 'heading', name: 'T1', depth: 1, id: ids.t1 },
  { kind: 'heading', name: 'T2', depth: 2, id: ids.t2 },
  { kind: 'heading', name: 'Target', depth: 3, id: ids.target },
  { kind: 'heading', name: 'Branch', depth: 1, id: ids.branch },
  { kind: 'heading', name: 'B1', depth: 2, id: ids.b1 },
  { kind: 'heading', name: 'B2', depth: 3, id: ids.b2 },
  { kind: 'heading', name: 'B3', depth: 4, id: ids.b3 },
]

/** The seed-world tree for the store-fact pins (no sends fire — the
 *  ids stay undefined and the controls inert, the D-334 posture). */
const SEED_ROWS = treeRows()

const assignmentsFor = (rows: readonly LibraryRow[]): Record<string, Record<string, unknown>> => {
  const out: Record<string, Record<string, unknown>> = {}
  for (const row of rows) {
    if (row.kind !== 'instruction') continue
    out[row.name] = {}
    for (const column of PROJECTS) out[row.name][column.name] = { state: 'none', dirty: false }
  }
  return out
}

const mounted: VueWrapper[] = []

let pinia: ReturnType<typeof createPinia>

/**
 * The harness (the EyeHarness posture): the ONE actions owner created
 * exactly like App.vue does, and the region fact resolved through the
 * REAL resolver over the REAL stores — the App.vue wiring minus the
 * shell (the computed re-evaluates on every store fold, so a fact set
 * after the mount flows into the grid).
 */
const RegionHarness = defineComponent({
  components: { MatrixGrid },
  props: {
    rows: { type: Object as PropType<readonly MatrixRow[]>, required: true },
    // The D-14 gate: the eye tests need the hidden instructions shown
    // (the toolbar's toggle writes this ref in the app).
    showHidden: { type: Boolean, default: false },
  },
  setup(props) {
    provide(matrixActionsKey, createMatrixActions())
    const ui = useMatrixUi()
    ui.showHidden.value = props.showHidden
    provide(matrixUiKey, ui)
    const library = useLibraryStore()
    const projects = useProjectsStore()
    const regionError = computed(() =>
      resolveMatrixRegionError({
        writeError: library.writeError,
        libraryLoadFailed: library.loadFailed,
        libraryLoadError: library.loadError,
        projectsLoadFailed: projects.loadFailed,
        projectsLoadError: projects.loadError,
      }),
    )
    const assignments = computed(() =>
      assignmentsFor(props.rows as unknown as readonly LibraryRow[]),
    )
    return { regionError, assignments, projects: PROJECTS }
  },
  template:
    '<MatrixGrid :projects="projects" :rows="rows" :assignments="assignments" :region-error="regionError" />',
})

const mountGrid = (rows: readonly MatrixRow[], showHidden = false): VueWrapper => {
  const wrapper = mount(RegionHarness, {
    props: { rows, showHidden },
    global: { plugins: [pinia, i18n] },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return wrapper
}

/** Stubs the scroller's client sizes (happy-dom has no layout — the
 *  frozen spec's pattern) so the virtual window renders every row. */
const measureGrid = async (wrapper: VueWrapper): Promise<void> => {
  const scroller = wrapper.get('[role="grid"]').element as HTMLElement
  Object.defineProperty(scroller, 'clientWidth', { value: 1280, configurable: true })
  Object.defineProperty(scroller, 'clientHeight', { value: 800, configurable: true })
  await nextTick()
  await nextTick()
}

/** Drain a SUCCESSFUL eye send to ground — a REAL-TIME poll (the
 *  T-182/D-334 round-1 P2-1 precedent, settleEye in
 *  MatrixTreeRows.spec): VTU's flushPromises is one setImmediate
 *  turn, while the mock's revision record awaits `crypto.subtle.digest`
 *  (an external task) that can land after many cheap turns under
 *  load — the CI 47171159815 ubuntu-latest flake on this test's
 *  restore fold. vi.waitFor polls in wall-clock time, so the digest
 *  always has its window; a send that never lands trips the bound
 *  and reddens here, keeping the drain falsifiable. The REFUSAL arm
 *  needs no drain: `rejectWith` is a plain rejected promise, and
 *  flushPromises covers it deterministically. */
async function settleEyeSend(predicate: () => boolean): Promise<void> {
  try {
    await vi.waitFor(
      () => {
        expect(predicate()).toBe(true)
      },
      { timeout: 1000, interval: 10 },
    )
  } catch {
    throw new Error('the eye send did not settle within the drain bound')
  }
}

const bodyRow = (wrapper: VueWrapper, name: string): HTMLElement => {
  const row = wrapper
    .findAll('.grid-body [role="row"]')
    .find((candidate) => candidate.text().includes(name))
  if (row === undefined)
    throw new Error(
      `the grid renders no row for ${name}; rendered: [${wrapper
        .findAll('.grid-body [role="row"]')
        .map((candidate) => candidate.text())
        .join(' | ')}]`,
    )
  return row.element as HTMLElement
}

/** Drives the mocked sortable's onEnd (the row-drag.spec contract:
 *  `evt.item` is the dragged element, `evt.originalEvent` the native
 *  event whose type and coordinates route the drop). */
const dropRow = async (
  wrapper: VueWrapper,
  draggedName: string,
  targetName: string,
): Promise<void> => {
  const sortable = sortableState.constructed[sortableState.constructed.length - 1]
  if (sortable === undefined) throw new Error('the grid mounted no sortable instance')
  const elementFromPoint = document.elementFromPoint
  document.elementFromPoint = () => bodyRow(wrapper, targetName)
  try {
    const onEnd = sortable.options.onEnd as (event: unknown) => void
    onEnd({
      item: bodyRow(wrapper, draggedName),
      from: wrapper.get('.grid-body').element,
      originalEvent: new MouseEvent('mouseup', { clientX: 10, clientY: 10 }),
    })
    await flushPromises()
    await nextTick()
  } finally {
    document.elementFromPoint = elementFromPoint
  }
}

beforeEach(() => {
  resetMockState(PROFILE)
  pinia = createPinia()
  setActivePinia(pinia)
})

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  sortableState.constructed.length = 0
})

describe("the matrix family's error region (T-434, D-439)", () => {
  it('at rest renders no alert — zero DOM cost (the §12.2 budget)', async () => {
    const wrapper = mountGrid(SEED_ROWS)
    await measureGrid(wrapper)
    expect(wrapper.find('.app-error').exists()).toBe(false)
  })

  it('a recorded library write refusal renders through the alert — the code visible, the context naming the action', async () => {
    const wrapper = mountGrid(SEED_ROWS)
    await measureGrid(wrapper)
    const store = useLibraryStore()
    store.writeError = mockAppError('E_VALIDATION', 'errors.validation', {
      field: 'project_id',
      reason: 'no project has this id',
    })
    await nextTick()
    const alert = wrapper.find('.app-error')
    expect(alert.exists()).toBe(true)
    // UI-011's announce: the message cluster is the assertive live region.
    expect(alert.find('[role="alert"]').exists()).toBe(true)
    // UI-011's "why": the code is visible text.
    expect(alert.text()).toContain('E_VALIDATION')
    // The context line names the operation (the muted lead-in).
    expect(alert.get('.context .visually-hidden').text()).toBe('A matrix action')
  })

  it('the library read refusal renders (the startup-load surface) and the next successful read clears it', async () => {
    const wrapper = mountGrid(SEED_ROWS)
    await measureGrid(wrapper)
    const store = useLibraryStore()
    store.loadFailed = true
    store.loadError = mockAppError('E_DB_LOCKED', 'errors.db_locked')
    await nextTick()
    const alert = wrapper.find('.app-error')
    expect(alert.exists()).toBe(true)
    expect(alert.text()).toContain('E_DB_LOCKED')
    expect(alert.get('.context .visually-hidden').text()).toBe('Loading the library')
    // The reset: the store's own successful load clears the flags and
    // the display follows (the warm start's retry, the write-path
    // reload — the same observable).
    await store.load()
    await nextTick()
    expect(wrapper.find('.app-error').exists()).toBe(false)
  })

  it('the projects read refusal renders (the mid-session join surface) and a successful read clears it', async () => {
    const wrapper = mountGrid(SEED_ROWS)
    await measureGrid(wrapper)
    const projects = useProjectsStore()
    projects.loadFailed = true
    projects.loadError = mockAppError('E_DB_LOCKED', 'errors.db_locked')
    await nextTick()
    const alert = wrapper.find('.app-error')
    expect(alert.exists()).toBe(true)
    expect(alert.text()).toContain('E_DB_LOCKED')
    expect(alert.get('.context .visually-hidden').text()).toBe('Loading the projects')
    // The reset: a successful projects read — the sync store's
    // post-run refresh IS one (D-402's completed arm) — clears it.
    await projects.load()
    await nextTick()
    expect(wrapper.find('.app-error').exists()).toBe(false)
  })

  it('a standing write refusal outranks a standing read refusal', async () => {
    const wrapper = mountGrid(SEED_ROWS)
    await measureGrid(wrapper)
    const store = useLibraryStore()
    store.writeError = mockAppError('E_VALIDATION', 'errors.validation')
    store.loadFailed = true
    store.loadError = mockAppError('E_DB_LOCKED', 'errors.db_locked')
    await nextTick()
    const alert = wrapper.find('.app-error')
    expect(alert.exists()).toBe(true)
    expect(alert.text()).toContain('E_VALIDATION')
    expect(alert.text()).not.toContain('E_DB_LOCKED')
    expect(alert.get('.context .visually-hidden').text()).toBe('A matrix action')
  })

  it('the library read outranks the projects read (D-439 reading 7)', async () => {
    const wrapper = mountGrid(SEED_ROWS)
    await measureGrid(wrapper)
    const store = useLibraryStore()
    const projects = useProjectsStore()
    store.loadFailed = true
    store.loadError = mockAppError('E_DB_LOCKED', 'errors.db_locked')
    projects.loadFailed = true
    projects.loadError = mockAppError('E_DISK_FULL', 'errors.disk_full')
    await nextTick()
    const alert = wrapper.find('.app-error')
    expect(alert.text()).toContain('E_DB_LOCKED')
    expect(alert.text()).not.toContain('E_DISK_FULL')
  })

  it('the drag refusal outranks the region fact; the next drop attempt lets it resurface', async () => {
    const wrapper = mountGrid(
      dragWorldRows({
        g: 'h-id-0',
        t1: 'h-id-t1',
        t2: 'h-id-t2',
        target: 'h-id-target',
        branch: 'h-id-a',
        b1: 'h-id-b',
        b2: 'h-id-b2',
        b3: 'h-id-b3',
      }),
    )
    await measureGrid(wrapper)
    const store = useLibraryStore()
    store.writeError = mockAppError('E_VALIDATION', 'errors.validation')
    await nextTick()
    expect(wrapper.find('.app-error').get('.context .visually-hidden').text()).toBe(
      'A matrix action',
    )

    // The bounds-fixture drop: Branch (depths 1–4) INTO Target (depth
    // 3) — the ALG-062 alignment would start it at level 5 and push
    // the bottom past 6 (the composed pre-send refusal, no IPC).
    await dropRow(wrapper, 'Branch', 'Target')
    const alert = wrapper.find('.app-error')
    expect(alert.exists()).toBe(true)
    // The drag arm renders WITHOUT the context line (the alert is the
    // grid-local one — the composed envelope, no contextKey), and the
    // title is the dedicated bounds copy (D-440: the composed key
    // resolves through the catalog, not the generic validation text).
    expect(alert.find('.context').exists()).toBe(false)
    // The parity name span (D-492): the catalog line itself — the
    // ⚠ icon is presentational, never part of the name.
    expect(alert.get('.title .visually-hidden').text()).toBe(
      'The move was refused: a heading in the branch would leave heading levels 2 to 6.',
    )
    expect(alert.text()).toContain('E_VALIDATION')

    // The next drop attempt clears the drag refusal at its start (the
    // D-398 posture); this one plans silent (self-drop — no send), so
    // the region fact resurfaces (the accepted D-360 residual).
    await dropRow(wrapper, 'Branch', 'Branch')
    expect(wrapper.find('.app-error').get('.context .visually-hidden').text()).toBe(
      'A matrix action',
    )
  })

  it('a served row’s restore refusal surfaces end to end — the click records, the alert shows (the hide/restore pin)', async () => {
    // The restore-into-taken-name world (the mock's own refusal arm):
    // a hidden row, a visible NOCASE twin that took its name.
    const state = mockState()
    const hidden = state.library.find(
      (row): row is Extract<MockLibraryRow, { kind: 'instruction' }> => row.kind === 'instruction',
    )
    if (hidden === undefined) throw new Error('the mock world has no instruction row')
    hidden.state = 'hidden'
    state.library.push({
      ...hidden,
      id: 'eye-twin',
      title: hidden.title.toUpperCase(),
      state: 'active',
      position: 99,
      variants: hidden.variants.map((variant) => ({ ...variant })),
    })
    const store = useLibraryStore()
    await store.load()
    const rows: readonly MatrixRow[] = [
      { kind: 'heading', name: 'General', depth: 0 },
      {
        kind: 'instruction',
        name: hidden.title,
        depth: 1,
        text: 'Text.',
        hidden: true,
        variants: [],
        id: hidden.id,
      },
    ]
    const wrapper = mountGrid(rows, true)
    await measureGrid(wrapper)
    expect(wrapper.find('.app-error').exists()).toBe(false)

    wrapper.get('button.hide-btn').trigger('click')
    await flushPromises()
    await nextTick()

    // The store recorded the refusal (the display fact) and the
    // region alert presents it — UI-011 end to end.
    expect(store.writeError).not.toBeNull()
    expect(store.writeError?.code).toBe('E_VALIDATION')
    const alert = wrapper.find('.app-error')
    expect(alert.exists()).toBe(true)
    expect(alert.find('[role="alert"]').exists()).toBe(true)
    expect(alert.text()).toContain('E_VALIDATION')
  })

  it('a successful restore clears the standing refusal — the next attempt clears at its start', async () => {
    const state = mockState()
    const instructions = state.library.filter(
      (row): row is Extract<MockLibraryRow, { kind: 'instruction' }> => row.kind === 'instruction',
    )
    if (instructions.length < 2) throw new Error('the mock world needs two instruction rows')
    const refusedRow = instructions[0]!
    const okRow = instructions[1]!
    refusedRow.state = 'hidden'
    okRow.state = 'hidden'
    // The twin for the FIRST row only: its restore refuses, the
    // second's succeeds.
    state.library.push({
      ...refusedRow,
      id: 'eye-twin',
      title: refusedRow.title.toUpperCase(),
      state: 'active',
      position: 98,
      variants: refusedRow.variants.map((variant) => ({ ...variant })),
    })
    const store = useLibraryStore()
    await store.load()
    const rows: readonly MatrixRow[] = [
      { kind: 'heading', name: 'General', depth: 0 },
      {
        kind: 'instruction',
        name: refusedRow.title,
        depth: 1,
        text: 'Text.',
        hidden: true,
        variants: [],
        id: refusedRow.id,
      },
      {
        kind: 'instruction',
        name: okRow.title,
        depth: 1,
        text: 'Other.',
        hidden: true,
        variants: [],
        id: okRow.id,
      },
    ]
    const wrapper = mountGrid(rows, true)
    await measureGrid(wrapper)

    // The refused restore stands its envelope in the region.
    const eyeButtons = wrapper.findAll('button.hide-btn')
    expect(eyeButtons.length).toBe(2)
    await eyeButtons[0]!.trigger('click')
    await flushPromises()
    await nextTick()
    expect(wrapper.find('.app-error').exists()).toBe(true)
    expect(store.writeError?.code).toBe('E_VALIDATION')

    // The SECOND row's restore succeeds: its attempt cleared the
    // standing envelope at its start, the alert unmounts. The send
    // drains through the wall-clock poll (settleEyeSend) — the
    // success arm's revision record rides `crypto.subtle.digest`, an
    // external task one flushPromises turn cannot cover under load.
    await eyeButtons[1]!.trigger('click')
    await settleEyeSend(() => {
      const row = store.byId.get(okRow.id ?? '')
      return row?.kind === 'instruction' && (row as { state?: string }).state === 'active'
    })
    await nextTick()
    expect(store.writeError).toBeNull()
    expect(wrapper.find('.app-error').exists()).toBe(false)
    expect(
      store.byId.get(okRow.id ?? '')?.kind === 'instruction' &&
        (store.byId.get(okRow.id ?? '') as { state?: string }).state,
    ).toBe('active')
  })

  it('an assignment_set refusal through the real actions surfaces (the card’s write pin, over the real mock IPC)', async () => {
    const wrapper = mountGrid(SEED_ROWS)
    await measureGrid(wrapper)
    const store = useLibraryStore()
    expect(wrapper.find('.app-error').exists()).toBe(false)
    // The REAL actions owner's send: the mock refuses the unknown
    // pair on the project_id field before the variant is evaluated.
    const actions = createMatrixActions()
    await actions.cell.assignVariant('no-such-project', 'no-such-instruction', null)
    await flushPromises()
    await nextTick()
    expect(store.writeError).not.toBeNull()
    expect(store.writeError?.code).toBe('E_VALIDATION')
    const alert = wrapper.find('.app-error')
    expect(alert.exists()).toBe(true)
    expect(alert.text()).toContain('E_VALIDATION')
    expect(alert.get('.context .visually-hidden').text()).toBe('A matrix action')
  })
})
