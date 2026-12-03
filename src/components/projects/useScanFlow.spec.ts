// The scan flow's component tests (T-158, T-159, PRJ-002/005,
// NFR-015, SYS-003, §8 S2) over the REAL mock backend: the acceptance
// battery — cancellation reaches `scan_cancel`, the window stays
// responsive under the event stream, the configuration line and the
// indicator ride the landed payload — plus the wire arms (completed,
// cancelled, refused), the settings gate, the selection model, the
// re-run, the listener lifecycle, and — T-159 — the scan_commit
// battery (exactly the checked rows, the close-and-refresh, the
// refusal arms, the guard, the belts, the busy commit).
//
// The tests drive the REAL flow (the composable App.vue owns) inside a
// host component rendering the REAL ScanDialog, against the REAL mock
// (VITE_IPC_MOCK is always on in Vitest). The progress seam gets the
// mock bus's accessor — the same shape the facade's `ipc.events`
// serves in this mock runtime (T-417/D-373: there the facade IS the
// bus's function). Two needs the mock
// cannot schedule on its own — a walk that waits for the test, and a
// refusal — are synthesized at the facade seam (the AddProjectFlow
// idiom: no module mocks; the captured original is captured before
// the assignment and called unbound, never re-entered — the D-272
// spy rule).
//
// The oracles are the spec literals, the wire docs and the useDialog
// state: NFR-015's "closing the scan window means cancel", PRJ-002's
// counters/configuration sentence, ERR-002's payload-less cancelled
// verdict, PRJ-006's checked-by-default.
import { beforeEach, afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { ipc } from '../../ipc'
import { mockEvents, mockEventBus } from '../../ipc/mock/events'
import { mockState, resetMockState } from '../../ipc/mock/state'
import { useProjectsStore } from '../../stores/projects/store'
import type { FixtureProfile } from '../../ipc/fixtures/generator'
import type { ScanCommitResultWire, ScanRunOutcomeWire } from '../../ipc/contract'
import { i18n } from '../../i18n'
import ScanDialog from './ScanDialog.vue'
import { useScanFlow } from './useScanFlow'

/** A small pinned world; the scan reads the settings store, not the rows. */
const PROFILE: FixtureProfile = {
  seed: 21,
  projects: 4,
  instructions: 3,
  headings: 1,
  assignments: 5,
  archivedProjects: 1,
  variantsPerInstruction: 1,
  exclusions: 2,
}

beforeEach(() => {
  setActivePinia(createPinia())
  resetMockState(PROFILE)
})

// The flow specs mount ATTACHED (the native <dialog> close path needs
// a connected tree) — unmounted in afterEach, the BaseModal.spec
// pattern: a failed assertion must not leak the tree into
// document.body, and an unmount tears any still-open dialog out of
// BaseModal's module-level registry.
const mounted: VueWrapper[] = []

/** The mock bus's accessor, in the seam's minimal shape. */
const seam = () => ({ onScanProgress: mockEvents.scanProgress.on })

/**
 * The host: the flow + the window, wired exactly like App.vue's scan
 * block (destructured refs, v-model:selection, the again emit). The
 * flow assigns itself out of setup during mount().
 */
const mountFlow = (
  options: Parameters<typeof useScanFlow>[0] = { events: seam() },
): { wrapper: VueWrapper; flow: ReturnType<typeof useScanFlow> } => {
  let flow!: ReturnType<typeof useScanFlow>
  const Host = defineComponent({
    setup() {
      flow = useScanFlow(options)
      return () => [
        h(ScanDialog, {
          dialog: flow.dialog,
          state: flow.state,
          selection: flow.selection.value,
          committing: flow.committing.value,
          'onUpdate:selection': (value: readonly string[]) => {
            flow.selection.value = value
          },
          onAgain: () => flow.rescan(),
          onCommit: () => flow.commit(),
        }),
      ]
    },
  })
  const wrapper = mount(Host, {
    global: { plugins: [i18n, createPinia()] },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return { wrapper, flow }
}

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

/**
 * Settles the microtask queue, bounded by the named predicate: the
 * mock walk runs on `Promise.resolve()` yields (its documented
 * cancel seam), so the completed answer and its folds need several
 * microtask rounds; exceeding the bound fails the setup loudly
 * instead of passing on a race.
 */
async function settleUntil(predicate: () => boolean): Promise<void> {
  for (let round = 0; round < 100; round += 1) {
    await flushPromises()
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error('the flow did not settle within the drain bound')
}

const scanDialogOf = (wrapper: VueWrapper): DOMWrapper<Element> => {
  const found = wrapper
    .findAll('dialog.modal')
    .find((node) => node.find('h2').text().startsWith('Scan — '))
  if (found === undefined) throw new Error('the scan window is not open')
  return found
}

const actionButton = (dialog: DOMWrapper<Element>, label: string): HTMLButtonElement => {
  const found = dialog
    .findAll('.modal-actions button')
    .find((button) => button.text().trim() === label)
  if (found === undefined) throw new Error(`the ${label} button is not rendered`)
  return found.element as HTMLButtonElement
}

/** Holds `scan_start` at the facade seam (the walk waits for the
 * test), recording every cancel through the captured original. */
function holdScanStart(): {
  release: (answer: ScanRunOutcomeWire) => void
  cancelCalls: string[]
  restore: () => void
} {
  const realStart = ipc.commands.scanStart
  const realCancel = ipc.commands.scanCancel
  let release!: (answer: ScanRunOutcomeWire) => void
  const held = new Promise<ScanRunOutcomeWire>((resolve) => {
    release = resolve
  })
  ipc.commands.scanStart = () => held
  const cancelCalls: string[] = []
  ipc.commands.scanCancel = () => {
    cancelCalls.push('scan_cancel')
    return realCancel()
  }
  return {
    release,
    cancelCalls,
    restore: () => {
      ipc.commands.scanStart = realStart
      ipc.commands.scanCancel = realCancel
    },
  }
}

/** Records every `scan_commit` call through the captured original
 * (the D-272 rule: captured before the assignment, called unbound,
 * never re-entered) and lets the REAL mock commit underneath. */
function spyScanCommit(): { calls: string[][]; restore: () => void } {
  const realCommit = ipc.commands.scanCommit
  const calls: string[][] = []
  ipc.commands.scanCommit = (paths: string[]) => {
    calls.push([...paths])
    return realCommit(paths)
  }
  return {
    calls,
    restore: () => {
      ipc.commands.scanCommit = realCommit
    },
  }
}

/** Holds `scan_commit` at the facade seam (the commit waits for the
 * test), recording every call; the release answers the typed no-op. */
function holdScanCommit(): {
  calls: string[][]
  release: () => void
  restore: () => void
} {
  const realCommit = ipc.commands.scanCommit
  let release!: (answer: ScanCommitResultWire) => void
  const held = new Promise<ScanCommitResultWire>((resolve) => {
    release = resolve
  })
  const calls: string[][] = []
  ipc.commands.scanCommit = (paths: string[]) => {
    calls.push([...paths])
    return held
  }
  return {
    calls,
    release: () => release({ entries: [], probe_failed: false }),
    restore: () => {
      ipc.commands.scanCommit = realCommit
    },
  }
}

describe('useScanFlow — the S2 main line (pick, progress, results)', () => {
  it('the entry opens the window on the mock pick and the walk lands the results', async () => {
    const { wrapper, flow } = mountFlow()
    flow.start()
    // The walk settles: the window shows the completed phase over the
    // mock's classification (the synthetic discovered repo is the New
    // group's guaranteed member — the mock's own documented shape).
    await settleUntil(() => flow.state.phase === 'completed')
    const dialog = scanDialogOf(wrapper)
    expect(flow.dialog.open).toBe(true)
    // The window's payload carries the settings store's ACTIVE scan
    // configuration (the mock's §6.5 defaults).
    expect(flow.dialog.payload?.maxDepth).toBe(6)
    expect(flow.dialog.payload?.excludeNames).toEqual([
      'node_modules',
      'vendor',
      '.git',
      'dist',
      'build',
      'target',
      '.venv',
    ])
    // The configuration line renders the depth (PRJ-002: "the modal
    // also shows the active scan configuration").
    expect(dialog.find('.modal-text').text()).toContain('Depth 6')
    // The results render in three groups and the groups' chips match
    // the folded state.
    const counts = dialog.findAll('.scan-group h3 .chip').map((chip) => chip.text())
    expect(counts).toEqual([
      String(flow.state.results.newRows.length),
      String(flow.state.results.knownRows.length),
      String(flow.state.results.skippedRows.length),
    ])
    expect(flow.state.results.newRows.length).toBeGreaterThan(0)
    // The indeterminate indicator is present (the element never
    // leaves the markup; the phase block hides it in the result view).
    expect(dialog.find('progress.scan-bar').exists()).toBe(true)
  })

  it('PRJ-006: the completed answer checks every New row — the model carries them out', async () => {
    const { flow } = mountFlow()
    flow.start()
    await settleUntil(() => flow.state.phase === 'completed')
    const newPaths = flow.state.results.newRows.map((row) => row.path)
    expect(newPaths.length).toBeGreaterThan(0)
    expect([...flow.selection.value]).toEqual(newPaths)
  })

  it('the window stays responsive under the event stream: a tick folds into the counters live', async () => {
    // The acceptance's liveness arm: with the walk held at the facade
    // seam, one ScanProgressEvent object through the REAL seam
    // updates the state and the rendered counters and path before any
    // answer lands.
    const hold = holdScanStart()
    try {
      const { wrapper, flow } = mountFlow()
      flow.start()
      await settleUntil(() => flow.dialog.open)
      expect(flow.state.phase).toBe('scanning')
      // One event object, the wire's shape, folded wholesale.
      mockEvents.scanProgress.emit({
        checked: 7,
        found: 1,
        current_path: '/home/dev/repos/picked-project/walking',
      })
      await nextTick()
      expect(flow.state.progress.checked).toBe(7)
      expect(flow.state.progress.found).toBe(1)
      expect(flow.state.progress.currentPath).toBe('/home/dev/repos/picked-project/walking')
      const dialog = scanDialogOf(wrapper)
      expect(dialog.get('.scan-counters').text()).toContain('7')
      expect(dialog.get('.scan-path').text()).toBe('/home/dev/repos/picked-project/walking')
      // The phase-2 view stays hidden mid-stream; the indicator is on.
      expect(dialog.get('.scan-results').attributes('hidden')).toBeDefined()
      hold.release({ outcome: 'cancelled' })
      await settleUntil(() => !flow.dialog.open)
    } finally {
      hold.restore()
    }
  })

  it('the terminal counters ride the ANSWER, not a possibly-lagging last tick', async () => {
    const hold = holdScanStart()
    try {
      const { flow } = mountFlow()
      flow.start()
      await settleUntil(() => flow.dialog.open)
      // A mid-stream tick that UNDERSHOOTS the walk's end...
      mockEvents.scanProgress.emit({ checked: 3, found: 0, current_path: '/mid' })
      await nextTick()
      // ...and the completed answer carrying the terminal facts (the
      // wire docs: the same facts the event carried, at their final
      // values).
      hold.release({
        outcome: 'completed',
        checked: 41,
        found: 12,
        repositories: [{ path: '/root/alpha', path_key: '/root/alpha', class: 'new' }],
        skipped: [],
      })
      await settleUntil(() => flow.state.phase === 'completed')
      expect(flow.state.progress.checked).toBe(41)
      expect(flow.state.progress.found).toBe(12)
      // The walk's last position stays the path the ticks carried.
      expect(flow.state.progress.currentPath).toBe('/mid')
    } finally {
      hold.restore()
    }
  })
})

describe('useScanFlow — cancellation (NFR-015: closing the window means cancel)', () => {
  it('the Cancel button mid-scan sends scan_cancel and closes the window', async () => {
    const hold = holdScanStart()
    try {
      const { wrapper, flow } = mountFlow()
      flow.start()
      await settleUntil(() => flow.dialog.open)
      actionButton(scanDialogOf(wrapper), 'Cancel').click()
      await flushPromises()
      // The window closed with the typed result; the wire got the
      // cancel exactly once.
      expect(flow.dialog.open).toBe(false)
      expect(flow.dialog.result).toBe('cancel')
      expect(hold.cancelCalls).toEqual(['scan_cancel'])
      // The held walk answers the payload-less cancelled verdict
      // (ERR-002): the fold keeps no state.
      hold.release({ outcome: 'cancelled' })
      await flushPromises()
      expect(flow.state.results.newRows).toEqual([])
    } finally {
      hold.restore()
    }
  })

  it('Esc mid-scan is the same cancellation (the close watcher owns the flip, not the button)', async () => {
    const hold = holdScanStart()
    try {
      const { flow } = mountFlow()
      flow.start()
      await settleUntil(() => flow.dialog.open)
      // A real Escape keydown (BaseModal's document-level capture
      // listener owns the Esc path; ArchiveProjectDialog.spec's way).
      const target = document.activeElement ?? document.body
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await flushPromises()
      expect(flow.dialog.open).toBe(false)
      expect(flow.dialog.result).toBe('close')
      expect(hold.cancelCalls).toEqual(['scan_cancel'])
      hold.release({ outcome: 'cancelled' })
      await flushPromises()
    } finally {
      hold.restore()
    }
  })

  it('closing after the answer lands sends no cancel (nothing is live)', async () => {
    const realCancel = ipc.commands.scanCancel
    const cancelCalls: string[] = []
    ipc.commands.scanCancel = () => {
      cancelCalls.push('scan_cancel')
      return realCancel()
    }
    try {
      const { wrapper, flow } = mountFlow()
      flow.start()
      await settleUntil(() => flow.state.phase === 'completed')
      actionButton(scanDialogOf(wrapper), 'Cancel').click()
      await flushPromises()
      expect(flow.dialog.open).toBe(false)
      expect(cancelCalls).toEqual([])
    } finally {
      ipc.commands.scanCancel = realCancel
    }
  })

  it('a completed answer landing after the close folds NOTHING (the reading-4 guarantee)', async () => {
    // The race arm: the user closes mid-walk, scan_cancel is the
    // harmless no-op past the walk's point of no return (SYS-003),
    // and the walk still answers completed. The abandoned pass must
    // leave no state: the phase stays scanning, no groups, no
    // selection on the owner's surface (the commit card's input).
    const hold = holdScanStart()
    try {
      const { flow } = mountFlow()
      flow.start()
      await settleUntil(() => flow.dialog.open)
      flow.dialog.hide('cancel')
      await flushPromises()
      expect(hold.cancelCalls).toEqual(['scan_cancel'])
      hold.release({
        outcome: 'completed',
        checked: 41,
        found: 5,
        repositories: [{ path: '/root/ghost', path_key: '/root/ghost', class: 'new' }],
        skipped: [],
      })
      await flushPromises()
      expect(flow.state.phase).toBe('scanning')
      expect(flow.state.results.newRows).toEqual([])
      expect([...flow.selection.value]).toEqual([])
    } finally {
      hold.restore()
    }
  })

  it('the subscription dies with the run (no listener leaks on the bus)', async () => {
    // The walk is held at the seam so the mid-flight subscription is
    // genuinely observable: subscribed at run start, released in the
    // run's finally.
    const hold = holdScanStart()
    try {
      const { flow } = mountFlow()
      expect(mockEventBus.listenerCount()).toBe(0)
      flow.start()
      await settleUntil(() => flow.dialog.open)
      expect(mockEventBus.listenerCount()).toBe(1)
      hold.release({ outcome: 'cancelled' })
      await settleUntil(() => !flow.dialog.open)
      expect(mockEventBus.listenerCount()).toBe(0)
    } finally {
      hold.restore()
    }
  })
})

describe('useScanFlow — the fresh pass (PRJ-002: Scan again)', () => {
  it('"Scan again" re-runs the same root: the state resets, the answer folds again', async () => {
    const { flow } = mountFlow()
    flow.start()
    await settleUntil(() => flow.state.phase === 'completed')
    const firstPaths = flow.state.results.newRows.map((row) => row.path)
    const firstRoot = flow.dialog.payload?.rootPath
    expect(firstPaths.length).toBeGreaterThan(0)
    expect(firstRoot).toBeTruthy()
    // Uncheck one row: the re-run must not keep the stale selection.
    flow.selection.value = firstPaths.slice(1)
    // The re-pass is held at the seam (the settings read is real, the
    // walk waits): the reset IS observable mid-flight — scanning at
    // zero, the selection emptied (the demo's startScan shape).
    const hold = holdScanStart()
    try {
      flow.rescan()
      await settleUntil(() => flow.state.phase === 'scanning')
      expect(flow.state.progress.checked).toBe(0)
      expect([...flow.selection.value]).toEqual([])
      hold.release({
        outcome: 'completed',
        checked: 3,
        found: 1,
        repositories: [{ path: '/root/again', path_key: '/root/again', class: 'new' }],
        skipped: [],
      })
      await settleUntil(() => flow.state.phase === 'completed')
    } finally {
      hold.restore()
    }
    // The second pass landed over the SAME root, the selection
    // re-checked (PRJ-006 every pass).
    expect(flow.dialog.payload?.rootPath).toBe(firstRoot)
    expect(flow.dialog.open).toBe(true)
    expect([...flow.selection.value]).toEqual(['/root/again'])
  })

  it("the re-pass reads the settings FRESH: an edited depth shows on the next pass (the demo's startScan rule)", async () => {
    const { wrapper, flow } = mountFlow()
    flow.start()
    await settleUntil(() => flow.state.phase === 'completed')
    expect(flow.dialog.payload?.maxDepth).toBe(6)
    // The §6.5 table changes under the open window (the Settings
    // window may stack over it per §11.3): the re-pass must show and
    // carry the CURRENT values, the same table scan_start itself
    // re-snapshots.
    const row = mockState().settings.find((item) => item.key === 'scan.max_depth')
    if (row === undefined) throw new Error('the scan.max_depth setting is missing')
    row.value = '12'
    flow.rescan()
    await settleUntil(() => flow.state.phase === 'completed')
    expect(flow.dialog.payload?.maxDepth).toBe(12)
    expect(scanDialogOf(wrapper).find('.modal-text').text()).toContain('Depth 12')
  })

  it('a settings read that FAILS after a good one refuses the pass too (the store keeps last-good values — the null check alone is dead)', async () => {
    // The round-2 P2 arm: after ANY successful load, `values` stays
    // non-null even when a later read fails (the store's own
    // last-good posture). The pass gate must read the FAILURE flag,
    // or every pass after the first runs on a config the frontend
    // cannot vouch for.
    const { flow } = mountFlow()
    flow.start()
    await settleUntil(() => flow.state.phase === 'completed')
    // The good load happened; the NEXT read fails.
    const real = ipc.commands.settingsGet
    ipc.commands.settingsGet = () =>
      Promise.reject({
        code: 'E_DB_CORRUPT',
        message_key: 'errors.db_corrupt',
        params: {},
        details: null,
      })
    const realStart = ipc.commands.scanStart
    const startCalls: string[] = []
    ipc.commands.scanStart = (path: string) => {
      startCalls.push(path)
      return realStart(path)
    }
    try {
      flow.start()
      await settleUntil(() => flow.error.value !== null)
      // The refusal: the envelope surfaces, the open window stays
      // where it was (the start arm refuses before the pick), and no
      // new scan dialed.
      expect(flow.error.value?.code).toBe('E_DB_CORRUPT')
      expect(flow.state.phase).toBe('completed')
      expect(startCalls).toEqual([])
    } finally {
      ipc.commands.settingsGet = real
      ipc.commands.scanStart = realStart
    }
  })

  it('closing the window during the re-pass settings read wins: no resurrect, no scan (the round-2 race arm)', async () => {
    const { flow } = mountFlow()
    flow.start()
    await settleUntil(() => flow.state.phase === 'completed')
    // Hold the settings read: the user closes during the await. The
    // release answers a REAL list captured before the replacement
    // (the T-193 capture idiom): the arm is the close race, not the
    // declined wire-lie arm — a wire lie here would detach the mapper
    // throw, the P3-4 posture.
    const realSettings = ipc.commands.settingsGet
    const snapshot = await realSettings()
    let releaseSettings!: (items: typeof snapshot) => void
    const held = new Promise<typeof snapshot>((resolve) => {
      releaseSettings = resolve
    })
    ipc.commands.settingsGet = () => held
    const realStart = ipc.commands.scanStart
    const startCalls: string[] = []
    ipc.commands.scanStart = (path: string) => {
      startCalls.push(path)
      return realStart(path)
    }
    try {
      flow.rescan()
      await flushPromises()
      expect(flow.dialog.open).toBe(true)
      flow.dialog.hide('close')
      await flushPromises()
      // The read settles after the close: the re-pass must die with
      // the close — the window stays closed and no scan starts.
      releaseSettings(snapshot)
      await flushPromises()
      expect(flow.dialog.open).toBe(false)
      expect(startCalls).toEqual([])
      expect(flow.error.value).toBeNull()
    } finally {
      ipc.commands.settingsGet = realSettings
      ipc.commands.scanStart = realStart
    }
  })
})

describe('useScanFlow — the refusal arms (the region owns them)', () => {
  it('a refused scan_start closes the window and surfaces the envelope in the region', async () => {
    const real = ipc.commands.scanStart
    // The typed E_SYNC_RUNNING envelope, the real command's second
    // start arm (§7.10, the slot guard), synthesized at the seam —
    // the mock cannot hold a sync to produce it live.
    ipc.commands.scanStart = () =>
      Promise.reject({
        code: 'E_SYNC_RUNNING',
        message_key: 'errors.sync_running',
        params: {},
        details: null,
      })
    try {
      const { flow } = mountFlow()
      flow.start()
      await settleUntil(() => !flow.dialog.open && flow.error.value !== null)
      expect(flow.dialog.open).toBe(false)
      expect(flow.error.value?.code).toBe('E_SYNC_RUNNING')
      expect(flow.state.results.newRows).toEqual([])
    } finally {
      ipc.commands.scanStart = real
    }
  })

  it('a failed settings read refuses the start before the pick (no window on guessed config)', async () => {
    const realSettings = ipc.commands.settingsGet
    ipc.commands.settingsGet = () =>
      Promise.reject({
        code: 'E_DB_CORRUPT',
        message_key: 'errors.db_corrupt',
        params: {},
        details: null,
      })
    const realPick = ipc.commands.dialogPickFolder
    const picks: number[] = []
    ipc.commands.dialogPickFolder = () => {
      picks.push(1)
      return realPick()
    }
    try {
      const { flow } = mountFlow()
      flow.start()
      await settleUntil(() => flow.error.value !== null)
      expect(flow.dialog.open).toBe(false)
      expect(flow.error.value?.code).toBe('E_DB_CORRUPT')
      expect(picks).toEqual([])
    } finally {
      ipc.commands.settingsGet = realSettings
      ipc.commands.dialogPickFolder = realPick
    }
  })

  it('the mock pick answering null (the real dialog cancel) opens nothing', async () => {
    const real = ipc.commands.dialogPickFolder
    ipc.commands.dialogPickFolder = () => Promise.resolve(null)
    try {
      const { flow } = mountFlow()
      flow.start()
      await flushPromises()
      expect(flow.dialog.open).toBe(false)
      expect(flow.error.value).toBeNull()
    } finally {
      ipc.commands.dialogPickFolder = real
    }
  })

  it('a non-envelope rejection is a wiring bug: it marks nothing', async () => {
    const real = ipc.commands.dialogPickFolder
    ipc.commands.dialogPickFolder = () => Promise.reject(new Error('not an envelope'))
    try {
      const { flow } = mountFlow()
      flow.start()
      await flushPromises()
      expect(flow.dialog.open).toBe(false)
      expect(flow.error.value).toBeNull()
    } finally {
      ipc.commands.dialogPickFolder = real
    }
  })
})

describe('useScanFlow — the re-entrancy guard (rule 7)', () => {
  it('a second start while the pick is live is ignored', async () => {
    const real = ipc.commands.dialogPickFolder
    const picks: number[] = []
    let release!: () => void
    const held = new Promise<string>((resolve) => {
      release = () => resolve('/home/dev/repos/held-pick')
    })
    ipc.commands.dialogPickFolder = () => {
      picks.push(1)
      return held
    }
    try {
      const { flow } = mountFlow()
      flow.start()
      flow.start()
      await flushPromises()
      expect(picks).toEqual([1])
      release()
      await settleUntil(() => flow.state.phase === 'completed')
    } finally {
      ipc.commands.dialogPickFolder = real
    }
  })

  it('the flow stays usable after a cancelled pass (a fresh start re-runs for real)', async () => {
    const hold = holdScanStart()
    let flow!: ReturnType<typeof useScanFlow>
    try {
      ;({ flow } = mountFlow())
      flow.start()
      await settleUntil(() => flow.dialog.open)
      // Cancel the held pass: the run ends cancelled.
      flow.dialog.hide('cancel')
      await flushPromises()
      hold.release({ outcome: 'cancelled' })
      await flushPromises()
      expect(flow.dialog.open).toBe(false)
      expect(hold.cancelCalls).toEqual(['scan_cancel'])
    } finally {
      hold.restore()
    }
    // The REAL walk answers the fresh start (the same flow instance,
    // the real seam restored) — a cancelled pass left nothing wedged.
    flow.start()
    await settleUntil(() => flow.state.phase === 'completed')
    expect(flow.dialog.open).toBe(true)
    expect(flow.state.results.newRows.length).toBeGreaterThan(0)
  })
})

describe('useScanFlow — the commit (T-159, PRJ-002\'s "Add selected")', () => {
  it('sends scan_commit with EXACTLY the checked rows — the unchecked stay uncommitted', async () => {
    // The answer is shaped at the scan_start seam: the mock's own walk
    // guarantees exactly ONE New row (the synthetic discovered repo),
    // and the AC literal needs one checked AND one unchecked row.
    const hold = holdScanStart()
    try {
      const { wrapper, flow } = mountFlow()
      flow.start()
      await settleUntil(() => flow.dialog.open)
      hold.release({
        outcome: 'completed',
        checked: 2,
        found: 2,
        repositories: [
          { path: '/root/alpha', path_key: '/root/alpha', class: 'new' },
          { path: '/root/beta', path_key: '/root/beta', class: 'new' },
        ],
        skipped: [],
      })
      await settleUntil(() => flow.state.phase === 'completed')
      const newPaths = flow.state.results.newRows.map((row) => row.path)
      expect(newPaths).toEqual(['/root/alpha', '/root/beta'])
      // The completed walk would have published the discovered set
      // (SEC-003) — the test arranges what the mock's own walk does
      // for its own answer ("editing the row directly" posture).
      mockState().scanFindings = ['/root/alpha', '/root/beta']
      // Uncheck the FIRST New row through its checkbox (the user's
      // path): the model carries the checked remainder.
      const unchecked = newPaths[0]!
      const checks = scanDialogOf(wrapper).findAll('input.scan-check')
      await checks[0]!.setValue(false)
      expect([...flow.selection.value]).toEqual(['/root/beta'])
      const spy = spyScanCommit()
      const store = useProjectsStore()
      try {
        actionButton(scanDialogOf(wrapper), 'Add selected').click()
        await settleUntil(() => !flow.dialog.open)
        expect(spy.calls).toHaveLength(1)
        // The AC literal: only the checked rows went over the wire.
        expect(spy.calls[0]).toEqual(['/root/beta'])
        expect(spy.calls[0]).not.toContain(unchecked)
        // The settle predicate alone cannot tell a committed batch
        // from a REFUSED one (the refusal closes the window too —
        // round-1 P3-1): the transaction actually committed — no
        // region fact, and the committed row became a column.
        expect(flow.error.value).toBeNull()
        expect(store.columns.some((column) => column.name === 'beta')).toBe(true)
      } finally {
        spy.restore()
      }
    } finally {
      hold.restore()
    }
  })

  it('the settled commit closes the window and refreshes the columns through the store', async () => {
    const { wrapper, flow } = mountFlow()
    flow.start()
    await settleUntil(() => flow.state.phase === 'completed')
    // The columns may be unread at this point (the scan flow does not
    // read the projects store until the commit) — the refresh's
    // oracle is the committed row BECOMING a column (the add-flow
    // spec's idiom), not a count arithmetic over an unread store.
    const addedName = flow.state.results.newRows[0]!.name
    const store = useProjectsStore()
    expect(store.columns.some((column) => column.name === addedName)).toBe(false)
    // Reading 3's ORDER has its own oracle (round-1 P3-3a): when the
    // refresh's read starts, the window is ALREADY closed — the close
    // is the user's terminal act and lifts the §11.3 gate first.
    const realList = ipc.commands.projectsList
    let releaseList!: () => void
    const heldList = new Promise<Awaited<ReturnType<typeof realList>>>((resolve) => {
      releaseList = () => resolve(realList(null))
    })
    let windowOpenAtList: boolean | null = null
    ipc.commands.projectsList = () => {
      windowOpenAtList = flow.dialog.open
      return heldList
    }
    try {
      actionButton(scanDialogOf(wrapper), 'Add selected').click()
      await flushPromises()
      expect(flow.dialog.open).toBe(false)
      expect(windowOpenAtList).toBe(false)
      releaseList()
      await settleUntil(
        () => !flow.dialog.open && store.columns.some((column) => column.name === addedName),
      )
      expect(flow.error.value).toBeNull()
    } finally {
      ipc.commands.projectsList = realList
    }
  })

  it("a failed projects_list during the post-commit refresh keeps the store's last-good posture — never the flow's error", async () => {
    const realList = ipc.commands.projectsList
    try {
      const { wrapper, flow } = mountFlow()
      flow.start()
      await settleUntil(() => flow.state.phase === 'completed')
      const store = useProjectsStore()
      // A loaded store first: the last-good list is observable only
      // over a previous good read (the columns carry the fixture
      // rows, not yet the row the commit is about to append).
      await store.load()
      const columnsBefore = store.columns.length
      expect(columnsBefore).toBeGreaterThan(0)
      const addedName = flow.state.results.newRows[0]!.name
      expect(store.columns.some((column) => column.name === addedName)).toBe(false)
      ipc.commands.projectsList = () =>
        Promise.reject({
          code: 'E_DB_CORRUPT',
          message_key: 'errors.db_corrupt',
          params: {},
          details: null,
        })
      actionButton(scanDialogOf(wrapper), 'Add selected').click()
      await settleUntil(() => !flow.dialog.open)
      // The commit itself committed (the mock appended) but the
      // refresh failed: the flow's error stays null (a failed refresh
      // is never this flow's error — the T-157/D-285 idiom) and the
      // store keeps its last-good list.
      expect(flow.error.value).toBeNull()
      expect(store.columns.length).toBe(columnsBefore)
      expect(store.columns.some((column) => column.name === addedName)).toBe(false)
      expect(store.loadFailed).toBe(true)
    } finally {
      ipc.commands.projectsList = realList
    }
  })

  it('a refused scan_commit (the §7.10 envelope) closes the window and surfaces in the region', async () => {
    const real = ipc.commands.scanCommit
    // The typed E_VALIDATION envelope, the real command's
    // discovered-set arm (SEC-003, D-179), synthesized at the seam —
    // the window's own selection always satisfies the mock's rule.
    ipc.commands.scanCommit = () =>
      Promise.reject({
        code: 'E_VALIDATION',
        message_key: 'errors.validation',
        params: { field: 'path' },
        details: null,
      })
    try {
      const { wrapper, flow } = mountFlow()
      flow.start()
      await settleUntil(() => flow.state.phase === 'completed')
      actionButton(scanDialogOf(wrapper), 'Add selected').click()
      await settleUntil(() => !flow.dialog.open && flow.error.value !== null)
      expect(flow.dialog.open).toBe(false)
      expect(flow.error.value?.code).toBe('E_VALIDATION')
      // The busy flag came back down on the refusal arm too (round-2
      // P3: the finally owns the clearance — a success-only clear
      // would freeze the window's controls here).
      expect(flow.committing.value).toBe(false)
    } finally {
      ipc.commands.scanCommit = real
    }
  })

  it('a non-envelope scan_commit rejection marks nothing and leaves the window standing', async () => {
    const real = ipc.commands.scanCommit
    ipc.commands.scanCommit = () => Promise.reject(new Error('not an envelope'))
    try {
      const { wrapper, flow } = mountFlow()
      flow.start()
      await settleUntil(() => flow.state.phase === 'completed')
      actionButton(scanDialogOf(wrapper), 'Add selected').click()
      await flushPromises()
      // The wiring-bug posture: no region fact, and the completed
      // results stay honest — the window stands for a retry (unlike
      // run()'s refusal, no dead walk lies behind it).
      expect(flow.dialog.open).toBe(true)
      expect(flow.error.value).toBeNull()
      expect(flow.state.phase).toBe('completed')
      // The busy flag cleared (round-2 P3): the retry affordance is
      // back — the button re-enabled on the standing window.
      expect(flow.committing.value).toBe(false)
      expect(actionButton(scanDialogOf(wrapper), 'Add selected').disabled).toBe(false)
    } finally {
      ipc.commands.scanCommit = real
    }
  })

  it('a second commit while one is live is ignored (the guard)', async () => {
    const hold = holdScanCommit()
    try {
      const { wrapper, flow } = mountFlow()
      flow.start()
      await settleUntil(() => flow.state.phase === 'completed')
      // The FIRST entry rides the real button; the SECOND re-enters
      // the flow directly — while a commit is live the button is
      // disabled (the busy affordance, round-1 P3-4), so the click
      // path would be stopped by the disabled state, not by the
      // guard. The guard's own oracle is the direct re-entry.
      actionButton(scanDialogOf(wrapper), 'Add selected').click()
      await flushPromises()
      flow.commit()
      await flushPromises()
      expect(hold.calls).toHaveLength(1)
      hold.release()
      await settleUntil(() => !flow.dialog.open)
    } finally {
      hold.restore()
    }
  })

  it('no commit with the window closed (the belt behind the v-if)', async () => {
    const { flow } = mountFlow()
    flow.start()
    await settleUntil(() => flow.state.phase === 'completed')
    flow.dialog.hide('cancel')
    await flushPromises()
    const spy = spyScanCommit()
    try {
      flow.commit()
      await flushPromises()
      expect(spy.calls).toEqual([])
      expect(flow.dialog.open).toBe(false)
    } finally {
      spy.restore()
    }
  })

  it('no commit with nothing checked (the belt behind the disabled button)', async () => {
    const { wrapper, flow } = mountFlow()
    flow.start()
    await settleUntil(() => flow.state.phase === 'completed')
    const checks = scanDialogOf(wrapper).findAll('input.scan-check')
    // The cardinality guard (round-1 P3-2): with no New row the loop
    // below would be empty and the belt unexercised — the test would
    // pass vacuously.
    expect(checks.length).toBeGreaterThan(0)
    for (const check of checks) {
      await check.setValue(false)
    }
    expect(flow.selection.value.length).toBe(0)
    const spy = spyScanCommit()
    try {
      flow.commit()
      await flushPromises()
      expect(spy.calls).toEqual([])
      // The window stands — the user is still choosing.
      expect(flow.dialog.open).toBe(true)
    } finally {
      spy.restore()
    }
  })

  it('a live commit is BUSY: the flag rides the window, the action row rests announced, the checkboxes disable', async () => {
    const hold = holdScanCommit()
    try {
      const { wrapper, flow } = mountFlow()
      flow.start()
      await settleUntil(() => flow.state.phase === 'completed')
      expect(flow.committing.value).toBe(false)
      const dialog = scanDialogOf(wrapper)
      actionButton(dialog, 'Add selected').click()
      await flushPromises()
      // The held commit: the flag is up and the window's action row
      // rests ANNOUNCED (T-507/D-447 — no native disable, the
      // focusability fact; the dialog's own handlers are the block),
      // while the checkboxes keep their native disable (the recorded
      // deviation) — the sent copy is frozen; the view must not drift
      // from it (round-1 P3-4).
      expect(flow.committing.value).toBe(true)
      const add = actionButton(dialog, 'Add selected')
      expect(add.disabled).toBe(false)
      expect(add.getAttribute('aria-disabled')).toBe('true')
      expect(add.classList.contains('btn-resting')).toBe(true)
      const again = actionButton(dialog, 'Scan again')
      expect(again.disabled).toBe(false)
      expect(again.getAttribute('aria-disabled')).toBe('true')
      const checks = dialog.findAll('input.scan-check')
      expect(checks.length).toBeGreaterThan(0)
      for (const check of checks) {
        expect((check.element as HTMLInputElement).disabled).toBe(true)
      }
      hold.release()
      await settleUntil(() => !flow.dialog.open)
      // The fold settled: the flag came back down (success arm).
      expect(flow.committing.value).toBe(false)
    } finally {
      hold.restore()
    }
  })

  it('probe_failed: true in a settled answer is not a refusal — the window closes', async () => {
    const real = ipc.commands.scanCommit
    // D-196's typed partial success: the rows are committed but the
    // write-access probe did not run. Its presentation is the
    // deferred UI-002 design; the commit step's fold must not mistake
    // the flag for a refusal.
    ipc.commands.scanCommit = () => Promise.resolve({ entries: [], probe_failed: true })
    try {
      const { wrapper, flow } = mountFlow()
      flow.start()
      await settleUntil(() => flow.state.phase === 'completed')
      actionButton(scanDialogOf(wrapper), 'Add selected').click()
      await settleUntil(() => !flow.dialog.open)
      expect(flow.error.value).toBeNull()
    } finally {
      ipc.commands.scanCommit = real
    }
  })
})
