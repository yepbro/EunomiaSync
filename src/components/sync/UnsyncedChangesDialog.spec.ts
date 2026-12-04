// The live "Unsynced changes" dialog's spec (T-200, MAIN-026, S9):
// the window's own battery over the REAL mock IPC (the vitest
// backend — VITE_IPC_MOCK=1 in vite.config.ts's test.env), in the
// SyncPanel.spec harness idiom: a fresh Pinia and world per test, the
// fixture world's verdict set owned per test (the store.spec
// cleanVerdicts posture).
//
// What the battery pins (each falsifiable against a spec literal or
// the mock world's facts, never a mirror of the implementation):
//
// 1. THE LIST (MAIN-026): one row per dirty project naming the
//    project and its target file (§9.4 phase 1 step 2's shape), with
//    scheme C's `<STEM>.project.md` conversion; the list FOLLOWS the
//    `state://dirty` set — a diff folded into the store's public
//    `watchDirty` seam (no mock source exists yet, the D-112 facade
//    line; the store.spec hand-rolled-bus idiom) renders and drops
//    rows in the open window; a refused path read (T-407's
//    `project_target_path` — the light command the rows are fetched
//    through since the preview build per row was retired) is the
//    benign race and drops exactly its row (D-342 reading 6); one
//    call of the new command serves one dirty row (the map and the
//    in-flight set guard), and the path it answers renders verbatim.
// 2. THE EMPTY STATE (MAIN-026): "Everything is synced." with the
//    "Run sync" button shown, resting on the empty dirty set — the
//    LIVE member of its disable hand announces (`aria-disabled` +
//    the resting dim, the T-518/D-456 reading; the mock-up's
//    renderPendingList fact held as the announced rest, reading 2);
//    the empty state does NOT flash while the target-file reads are
//    in flight (reading 7 — the honest-absence posture of D-339
//    reading 3).
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import UnsyncedChangesDialog from './UnsyncedChangesDialog.vue'
import { useDialog, type Dialog } from '../ui/useDialog'
import { i18n } from '../../i18n'
import { ipc } from '../../ipc'
import { mockState, resetMockState, type MockProjectRow } from '../../ipc/mock/state'
import { mockAppError } from '../../ipc/mock/errors'
import { busEvent, createEventBus } from '../../ipc/mock/events'
import type { FixtureProfile } from '../../ipc/fixtures/generator'
import type { DirtyEventWire } from '../../ipc/contract'
import { useSyncStore, type DirtyEvents } from '../../stores/sync/store'

/** A small pinned world: 3 projects (the last archived), a few rows. */
const PROFILE: FixtureProfile = {
  seed: 41,
  projects: 3,
  instructions: 4,
  headings: 1,
  assignments: 4,
  archivedProjects: 1,
  variantsPerInstruction: 1,
  exclusions: 1,
}

// ---------------------------------------------------------------------------
// World staging (the cleanVerdicts posture) and helpers.
// ---------------------------------------------------------------------------

/** The mock's active rows, in `sort_order` — the store's row order. */
function activeRows(): MockProjectRow[] {
  return mockState()
    .projects.filter((row) => row.state === 'active')
    .sort((a, b) => a.sortOrder - b.sortOrder)
}

/** Exactly the first `count` active rows dirty, none else. */
function stageDirty(count: number): void {
  const rows = activeRows()
  rows.forEach((row, index) => {
    row.dirty = index < count
  })
}

/**
 * The hand-rolled `state://dirty` bus: no mock source (and no mock
 * accessor) exists yet — the store.spec idiom, typed against the real
 * wire payload.
 */
function makeDirtyBus(): DirtyEvents & { emit: (payload: DirtyEventWire) => void } {
  const bus = createEventBus<{ 'state://dirty': DirtyEventWire }>()
  const accessor = busEvent(bus, 'state://dirty')
  return { onDirtyChange: accessor.on, emit: (payload) => accessor.emit(payload) }
}

const mounted: VueWrapper[] = []

beforeEach(() => {
  resetMockState(PROFILE)
})

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

/**
 * Loads the sync store against the fresh world, then mounts the OPEN
 * dialog attached to the document (BaseModal's focus work wants a
 * connected element). The pinia is the test's active one, so the test
 * reaches THE store instance the dialog consumes.
 */
async function mountDialog(): Promise<{
  wrapper: VueWrapper
  store: ReturnType<typeof useSyncStore>
}> {
  const pinia = createPinia()
  setActivePinia(pinia)
  const store = useSyncStore()
  await store.load()
  const dialog: Dialog<void, 'close'> = useDialog()
  dialog.show(undefined)
  const wrapper = mount(UnsyncedChangesDialog, {
    attachTo: document.body,
    props: { dialog },
    global: { plugins: [pinia, i18n] },
  })
  mounted.push(wrapper)
  await flushPromises()
  return { wrapper, store }
}

/**
 * The rendered rows' (project, file) pairs, in render order, read
 * through the cells' parity pairs (D-492): the project cell's AT-read
 * name span; the file twin's inner `<code>` (the aria-hidden twin
 * carries the visible code element).
 */
function renderedRows(wrapper: VueWrapper): { project: string; file: string }[] {
  return wrapper.findAll('tbody tr').map((row) => ({
    project: row.get('.ss-proj .visually-hidden').text(),
    file: row.get('.ss-file code').text(),
  }))
}

// ---------------------------------------------------------------------------
// 1. The list (MAIN-026)
// ---------------------------------------------------------------------------

describe('UnsyncedChangesDialog list (MAIN-026)', () => {
  it('renders one row per dirty project naming the project and its target file', async () => {
    stageDirty(2)
    const { wrapper } = await mountDialog()
    const world = activeRows().slice(0, 2)
    expect(renderedRows(wrapper)).toEqual(
      world.map((row) => ({
        project: row.name,
        // §9.4 phase 1 step 2, scheme A/B: `<root>/<base_name>` —
        // the fixture default's literal, the mock world's own fact.
        file: `${row.path}/AGENTS.md`,
      })),
    )
  })

  it('the table headers and row cells carry the parity pairs (D-492)', async () => {
    // The walk's convicted table (D-485 fact 3): bare th/td text
    // exposes empty on the WebKitGTK bridge. Each header and cell now
    // names itself through the visually-hidden span; the visible twin
    // is aria-hidden carrying the same string, so a healthy engine
    // reads it once. A mutant stripping a span (or un-hiding a twin)
    // goes red here.
    stageDirty(1)
    const { wrapper } = await mountDialog()
    const world = activeRows()[0]
    const headers = wrapper.findAll('thead th')
    expect(headers.map((th) => th.get('.visually-hidden').text())).toEqual([
      'Project',
      'Target file',
    ])
    expect(headers.map((th) => th.get('span[aria-hidden="true"]').text())).toEqual([
      'Project',
      'Target file',
    ])
    const row = wrapper.get('tbody tr')
    expect(row.get('.ss-proj .visually-hidden').text()).toBe(world.name)
    expect(row.get('.ss-proj span[aria-hidden="true"]').text()).toBe(world.name)
    expect(row.get('.ss-file .visually-hidden').text()).toBe(`${world.path}/AGENTS.md`)
    expect(row.get('.ss-file code').text()).toBe(`${world.path}/AGENTS.md`)
    // The file twin too (review r1 P2-2): the twin read selects on the
    // aria-hidden attribute — un-hiding it reds here.
    expect(row.get('.ss-file span[aria-hidden="true"]').text()).toBe(`${world.path}/AGENTS.md`)
    // The caption's coexistence (the D-492 pin): the table's
    // visually-hidden caption rides beside the parity pairs, naming
    // the whole table.
    expect(wrapper.get('caption.visually-hidden').text()).toBe(
      'Projects with unsynced changes and their target files',
    )
  })

  it("the window's subtitle and hint paragraphs carry the parity pairs (D-492)", async () => {
    // The walk convicted "the dialog subtitles" class on THIS dialog
    // (D-485 fact 3) — both prose lines name themselves the same way.
    stageDirty(0)
    const { wrapper } = await mountDialog()
    const subtitle = wrapper.get('p.modal-text')
    expect(subtitle.get('.visually-hidden').text()).toBe(
      'Projects whose current assignments differ from the last sync.',
    )
    expect(subtitle.get('span[aria-hidden="true"]').text()).toBe(
      'Projects whose current assignments differ from the last sync.',
    )
    const hint = wrapper.get('p.ps-hint')
    expect(hint.get('.visually-hidden').text()).toBe(
      'Files change only on the explicit “Run sync” command (G5) — nothing is written meanwhile.',
    )
    expect(hint.get('span[aria-hidden="true"]').text()).toBe(
      'Files change only on the explicit “Run sync” command (G5) — nothing is written meanwhile.',
    )
  })

  it('one projectTargetPath call serves one dirty row, and its answer renders (T-407)', async () => {
    // The card's triage: one opening used to fire N FULL preview
    // builds (§9.2/§9.3, the heaviest §7.10 reads) for one target
    // path per row; the light command answers N paths with N row
    // lookups. The pins: every dirty row is fetched through THE NEW
    // command exactly once (a mutant reverting the fetch to
    // `projectBuildPreview` never touches this spy — `called` stays
    // empty — and the re-entry guard keeps repeats at one), and the
    // path that call answered is what the row renders.
    stageDirty(2)
    const world = activeRows().slice(0, 2)
    const called: string[] = []
    const real = ipc.commands.projectTargetPath
    ipc.commands.projectTargetPath = (projectId: string) => {
      called.push(projectId)
      return real(projectId)
    }
    try {
      const { wrapper } = await mountDialog()
      expect([...called].sort()).toEqual(world.map((row) => row.id).sort())
      expect(renderedRows(wrapper)).toEqual(
        world.map((row) => ({ project: row.name, file: `${row.path}/AGENTS.md` })),
      )
    } finally {
      ipc.commands.projectTargetPath = real
    }
  })

  it('a scheme C row names <STEM>.project.md — the §9.4 literal, guarded through the served contract', async () => {
    // The conversion itself lives in the target-path command's
    // contract (the backend computes the target path; the mock is its
    // stand-in) — the component renders the served `target_path`
    // verbatim (the round-1 P3-1 naming). The pin guards the
    // contract end to end: a backend that stopped converting goes
    // red HERE before any user sees the wrong file name.
    const row = activeRows()[0]
    row.scheme = 'C'
    row.baseName = 'CLAUDE.md'
    stageDirty(1)
    const { wrapper } = await mountDialog()
    expect(renderedRows(wrapper)).toEqual([
      { project: row.name, file: `${row.path}/CLAUDE.project.md` },
    ])
  })

  it('the open window follows a state://dirty diff (the live set)', async () => {
    stageDirty(1)
    const { wrapper, store } = await mountDialog()
    const world = activeRows()
    expect(renderedRows(wrapper)).toHaveLength(1)

    const dirty = makeDirtyBus()
    store.watchDirty(dirty)
    dirty.emit({ changes: [{ project_id: world[1].id, dirty: true }] })
    await flushPromises()
    expect(renderedRows(wrapper)).toEqual([
      { project: world[0].name, file: `${world[0].path}/AGENTS.md` },
      { project: world[1].name, file: `${world[1].path}/AGENTS.md` },
    ])

    dirty.emit({ changes: [{ project_id: world[0].id, dirty: false }] })
    await flushPromises()
    expect(renderedRows(wrapper)).toEqual([
      { project: world[1].name, file: `${world[1].path}/AGENTS.md` },
    ])
    store.stopDirtyWatching()
  })

  it('a refused path read drops exactly its row (the benign race, reading 6)', async () => {
    stageDirty(2)
    const refused = activeRows()[0].id
    const real = ipc.commands.projectTargetPath
    // The BENIGN arm exactly: the typed refusal naming `project_id` —
    // the narrowing the round-1 P1 fix introduced (anything else is a
    // real failure, see the non-benign pin below).
    ipc.commands.projectTargetPath = (projectId: string) =>
      projectId === refused
        ? Promise.reject(mockAppError('E_VALIDATION', 'errors.validation', { field: 'project_id' }))
        : real(projectId)
    try {
      const { wrapper } = await mountDialog()
      const world = activeRows().slice(0, 2)
      expect(renderedRows(wrapper)).toEqual([
        { project: world[1].name, file: `${world[1].path}/AGENTS.md` },
      ])
    } finally {
      ipc.commands.projectTargetPath = real
    }
  })

  it('an all-benign opening renders the empty state, never a blank window (round-2 P2-1)', async () => {
    stageDirty(1)
    const real = ipc.commands.projectTargetPath
    // The ONLY read takes the benign arm: the drop must REACH the
    // gates (a reactive write — the round-2 P2-1 staleness: a plain
    // Set add never invalidated them, leaving the window blank).
    ipc.commands.projectTargetPath = () =>
      Promise.reject(mockAppError('E_VALIDATION', 'errors.validation', { field: 'project_id' }))
    try {
      const { wrapper } = await mountDialog()
      const empty = wrapper.find('.hist-empty')
      expect(empty.exists()).toBe(true)
      expect(empty.get('.visually-hidden').text()).toBe('Everything is synced.')
      // The run gate still keys on the dirty set (the row IS dirty by
      // the store's facts — the start stays available, round-1 P1).
      const runButton = wrapper.find('.modal-actions button[type="button"].btn-primary')
      expect((runButton.element as HTMLButtonElement).disabled).toBe(false)
    } finally {
      ipc.commands.projectTargetPath = real
    }
  })

  it('a NON-benign read failure presents its envelope and never claims "Everything is synced." (round-1 P1)', async () => {
    stageDirty(1)
    const real = ipc.commands.projectTargetPath
    // A real failure arm of the command — the recovery-mode/DB-error
    // family (the Rust sources: the NoDatabase fallback, the
    // by-id read's `projects_store_to_app_error` classes, the
    // non-UTF-8 path) — must not launder into
    // an empty list: the window hides the list and presents the
    // envelope in its own error region (with a modal open the panel's
    // strip is inert).
    ipc.commands.projectTargetPath = () =>
      Promise.reject(mockAppError('E_DB_LOCKED', 'errors.db_locked'))
    try {
      const { wrapper } = await mountDialog()
      expect(wrapper.find('.hist-empty').exists()).toBe(false)
      expect(wrapper.find('tbody tr').exists()).toBe(false)
      // The envelope is the window's own (BaseModal's error region).
      expect(wrapper.find('.modal-error').exists()).toBe(true)
      // The run gate keys on the DIRTY SET (the round-1 P1 fix): the
      // start stays available — the run's own preflight re-does the
      // work.
      const runButton = wrapper.find('.modal-actions button[type="button"].btn-primary')
      expect((runButton.element as HTMLButtonElement).disabled).toBe(false)
    } finally {
      ipc.commands.projectTargetPath = real
    }
  })

  it('a post-burst admit never flashes the empty state while its file read is held (round-1 P3-2)', async () => {
    // The reviewer's exact scenario: the burst settled on a CLEAN
    // world (the empty state showing), THEN the live set admits a row
    // whose file read is held — the one-shot gate used to keep
    // claiming "Everything is synced." until the file landed.
    stageDirty(0)
    const world = activeRows()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const real = ipc.commands.projectTargetPath
    ipc.commands.projectTargetPath = (projectId: string) =>
      projectId === world[0].id ? gate.then(() => real(projectId)) : real(projectId)
    try {
      const { wrapper, store } = await mountDialog()
      // The clean world's honest empty state (the AT-read parity span,
      // D-492).
      expect(wrapper.find('.hist-empty').get('.visually-hidden').text()).toBe(
        'Everything is synced.',
      )
      const dirty = makeDirtyBus()
      store.watchDirty(dirty)
      dirty.emit({ changes: [{ project_id: world[0].id, dirty: true }] })
      await flushPromises()
      // The admit is live but its file is NOT known yet: neither the
      // empty state nor a row may render — nothing claims anything.
      expect(wrapper.find('.hist-empty').exists()).toBe(false)
      expect(wrapper.find('tbody tr').exists()).toBe(false)
      release()
      await flushPromises()
      expect(renderedRows(wrapper)).toEqual([
        { project: world[0].name, file: `${world[0].path}/AGENTS.md` },
      ])
      expect(wrapper.find('.hist-empty').attributes('hidden')).toBeDefined()
      store.stopDirtyWatching()
    } finally {
      ipc.commands.projectTargetPath = real
    }
  })

  it('same-named dirty projects render distinct rows and patch cleanly (round-1 P2)', async () => {
    // The legal world: names are NOT unique (§6.9 saves a duplicate;
    // the dirty join keeps same-named rows distinct by id alone). The
    // render keys on the row ID (the identity rule) — a structural
    // fix whose behavior twin is the CONTENT below: two same-named
    // rows stay distinct rows with their own files, and the live
    // patch keeps exactly the rows the diff keeps. (The reviewer's
    // suggested duplicate-key-warning oracle was probed against the
    // installed Vue 3.5.45 renderer: the keyed diff's boundary syncs
    // absorb equal-keyed rows in every order this window can reach —
    // the columns hold their wire order while the modal is open, so
    // only admit/drop patches occur — and the key-map warning at
    // runtime-core.esm-bundler.js:6773 never fires in them; the DOM
    // content itself is always patched from data. A warning
    // assertion here could never fail — a vacuous pin, rule 4 — so
    // the content pins are the oracle and the key choice stays a
    // review-enforced structural rule.)
    // Three active rows needed: the pinned world keeps one archived —
    // revived here (the test owns its world's facts).
    const archived = mockState().projects.find((row) => row.state === 'archived')
    expect(archived).toBeDefined()
    archived!.state = 'active'
    const world = activeRows()
    world[1].dirty = true
    world[2].dirty = true
    world[0].dirty = false
    world[2].name = world[1].name
    const { wrapper, store } = await mountDialog()
    // Both rows render; the file cells differ — the paths differ even
    // where the names collide.
    const before = renderedRows(wrapper)
    expect(before).toHaveLength(2)
    expect(before[0].project).toBe(before[1].project)
    expect(before[0].file).not.toBe(before[1].file)

    // The live patch keeps exactly the rows the diff keeps.
    const dirty = makeDirtyBus()
    store.watchDirty(dirty)
    dirty.emit({ changes: [{ project_id: world[1].id, dirty: false }] })
    await flushPromises()
    expect(renderedRows(wrapper)).toEqual([
      { project: world[2].name, file: `${world[2].path}/AGENTS.md` },
    ])
    store.stopDirtyWatching()
  })
})

// ---------------------------------------------------------------------------
// 2. The empty state (MAIN-026)
// ---------------------------------------------------------------------------

describe('UnsyncedChangesDialog empty state (MAIN-026)', () => {
  it('shows "Everything is synced." and the Run sync button resting on the clean world', async () => {
    stageDirty(0)
    const { wrapper } = await mountDialog()
    // The spec literal (MAIN-026's empty state), rendered by the list
    // skeleton; the table half hides with it. The parity pin (D-492):
    // the AT-read name span carries the spec literal, the visible twin
    // is aria-hidden with the same string.
    const empty = wrapper.find('.hist-empty')
    expect(empty.get('.visually-hidden').text()).toBe('Everything is synced.')
    expect(empty.get('span[aria-hidden="true"]').text()).toBe('Everything is synced.')
    expect(empty.attributes('hidden')).toBeUndefined()
    expect(wrapper.find('.ss-body').attributes('hidden')).toBeDefined()
    // The footer button shows (the acceptance's pairing) and rests on
    // the empty dirty set — the LIVE member of the disable hand
    // announces (the T-518/D-456 reading; the mock-up's
    // renderPendingList fact held honestly: the button stays
    // focusable, states why it cannot start, and the guard blocks).
    const runButton = wrapper.find('.modal-actions button[type="button"].btn-primary')
    expect(runButton.exists()).toBe(true)
    expect((runButton.element as HTMLButtonElement).disabled).toBe(false)
    expect(runButton.attributes('aria-disabled')).toBe('true')
    expect(runButton.classes('btn-resting')).toBe(true)
    // The guard: the resting button's activation lands nothing.
    await runButton.trigger('click')
    expect(wrapper.emitted('run')).toBeUndefined()
  })

  it('the empty-dirty flip under the focused Run button keeps the keyboard position (T-518)', async () => {
    // The D-456 pin (D-437's round-1 P3-3 follow-up): the dirty set
    // is live while the dialog stands — the store folds state://dirty
    // and the button's empty member re-derives — so the last dirty
    // row's clean event flips a FOCUSED Run button into its disable
    // state. The member announces instead (the live transition never
    // enters the native disabled state), so the keyboard position
    // survives. The property pin is the focusability oracle (HTML
    // bars a disabled control from focus — the browser drops the
    // focused position to body); the honest platform note rides from
    // T-433: happy-dom KEEPS a focused element focused through a
    // disable (verified by probe — the real browser's move-to-body is
    // NOT simulated here), so the property/attribute pins are what
    // redden under a disable-restoring mutant and the activeElement
    // half documents the intent.
    stageDirty(1)
    const { wrapper, store } = await mountDialog()
    const button = wrapper.find('.modal-actions button[type="button"].btn-primary')
    const el = button.element as HTMLButtonElement
    const rowId = activeRows()[0].id
    // The enabled face: focusable, unannounced — the start itself is
    // exercised after the settle below.
    el.focus()
    expect(document.activeElement).toBe(el)
    expect(el.disabled).toBe(false)
    expect(button.attributes('aria-disabled')).toBeUndefined()
    expect(button.classes('btn-resting')).toBe(false)

    // The live transition: the store's watch recalc empties the dirty
    // set under the focused button.
    const dirty = makeDirtyBus()
    store.watchDirty(dirty)
    dirty.emit({ changes: [{ project_id: rowId, dirty: false }] })
    await flushPromises()

    // The rest is announced, the control focusable, the position held.
    expect(el.disabled).toBe(false)
    expect(button.attributes('aria-disabled')).toBe('true')
    expect(button.classes('btn-resting')).toBe(true)
    expect(document.activeElement).toBe(el)
    // The guard: the resting button's activation lands nothing.
    await button.trigger('click')
    expect(wrapper.emitted('run')).toBeUndefined()

    // The settle: a dirty row re-admitted lifts the rest — the same
    // element, its start available again.
    dirty.emit({ changes: [{ project_id: rowId, dirty: true }] })
    await flushPromises()
    expect(el.disabled).toBe(false)
    expect(button.attributes('aria-disabled')).toBeUndefined()
    expect(button.classes('btn-resting')).toBe(false)
    expect(document.activeElement).toBe(el)
    await button.trigger('click')
    expect(wrapper.emitted('run')).toHaveLength(1)
    store.stopDirtyWatching()
  })

  it('the empty state does not flash while the target-file reads are in flight (reading 7)', async () => {
    stageDirty(1)
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const real = ipc.commands.projectTargetPath
    const only = activeRows()[0].id
    ipc.commands.projectTargetPath = () => gate.then(() => real(only))
    try {
      const { wrapper } = await mountDialog()
      // The read is held: no row, and NO "Everything is synced." — a
      // claim nobody served (the honest-absence posture).
      await flushPromises()
      expect(wrapper.find('.hist-empty').exists()).toBe(false)
      release()
      await flushPromises()
      // The settled read renders the row; the empty state stays out.
      const world = activeRows()
      expect(renderedRows(wrapper)).toEqual([
        { project: world[0].name, file: `${world[0].path}/AGENTS.md` },
      ])
      expect(wrapper.find('.hist-empty').attributes('hidden')).toBeDefined()
    } finally {
      ipc.commands.projectTargetPath = real
    }
  })
})
