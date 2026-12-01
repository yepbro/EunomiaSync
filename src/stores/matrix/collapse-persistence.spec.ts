// The collapse persistence bridge's spec (T-430, D-394). Vitest runs
// against the mock IPC backend, so `ipc.commands` IS the mock here —
// the mock's settings rows are the stand-in for the settings table,
// which makes the restart simulation honest: the bridge instance is
// torn down, the world is rebuilt around the PERSISTED row, and a
// fresh bridge must adopt what the previous one saved.
//
// The oracles (the card's AC at the seam the bridge owns):
// - the stored set lands in the owner at startup (the adoption);
// - a toggle reaches the wire as the one-key change (the round trip);
// - a fresh owner over the persisted world adopts it (the restart);
// - a toggle during the load flight outranks the stored set (the
//   touched-wins arm);
// - the adoption echo spends no wire write (the store's empty-diff
//   seam absorbs the no-op).
//
// The search restore-oracle itself lives in MatrixGrid.spec (the
// D-316 walk: the bypass never reads the set, clearing restores it) —
// the persisted set is the same set, so that pin is not duplicated.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, provide } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { ipc } from '../../ipc'
import { mockCommands } from '../../ipc/mock/commands'
import { mockState, resetMockState } from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'
import { matrixUiKey, useMatrixUi } from './ui'
import { useCollapsePersistence } from './collapse-persistence'

/** Any small world: the bridge reads only the settings family. */
const PROFILE: FixtureProfile = {
  seed: 21,
  projects: 2,
  instructions: 1,
  headings: 0,
  assignments: 1,
  archivedProjects: 0,
  variantsPerInstruction: 1,
  exclusions: 0,
}

/** Mounts the owner + the bridge exactly as App.vue does (one owner,
 * one bridge), exposing the owner for the writes the tests stage. */
const Harness = defineComponent({
  setup(_, { expose }) {
    const ui = useMatrixUi()
    provide(matrixUiKey, ui)
    useCollapsePersistence(ui)
    expose({ ui })
    return {}
  },
  template: '<div />',
})

const mounted: VueWrapper[] = []

beforeEach(() => {
  setActivePinia(createPinia())
  resetMockState(PROFILE)
})

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  vi.restoreAllMocks()
})

/** Overwrites the mock world's persisted collapse row (the tests own
 * the world's facts — the §5.7 posture). */
function seedStoredCollapse(value: string): void {
  const row = mockState().settings.find((item) => item.key === 'ui.tree_collapse')
  if (!row) throw new Error('mock world has no ui.tree_collapse row')
  row.value = value
}

/** The mock world's persisted collapse row text. */
function storedCollapse(): string {
  const row = mockState().settings.find((item) => item.key === 'ui.tree_collapse')
  if (!row) throw new Error('mock world has no ui.tree_collapse row')
  return row.value
}

describe('useCollapsePersistence', () => {
  it('adopts the stored set at startup', async () => {
    seedStoredCollapse('["General","Deployment"]')
    const wrapper = mount(Harness)
    mounted.push(wrapper)
    await flushPromises()
    const ui = (wrapper.vm as unknown as { ui: ReturnType<typeof useMatrixUi> }).ui
    expect([...ui.collapsedSectionIds.value]).toEqual(['General', 'Deployment'])
  })

  it('a resting world adopts the empty default — the all-expanded launch', async () => {
    const wrapper = mount(Harness)
    mounted.push(wrapper)
    await flushPromises()
    const ui = (wrapper.vm as unknown as { ui: ReturnType<typeof useMatrixUi> }).ui
    expect(ui.collapsedSectionIds.value.size).toBe(0)
  })

  it('a toggle reaches the wire as the one-key change and lands in the world', async () => {
    const wrapper = mount(Harness)
    mounted.push(wrapper)
    await flushPromises()
    const ui = (wrapper.vm as unknown as { ui: ReturnType<typeof useMatrixUi> }).ui
    ui.collapsedSectionIds.value = new Set(['General'])
    await flushPromises()
    expect(storedCollapse()).toBe('["General"]')
  })

  it('the adoption echo spends no wire write', async () => {
    seedStoredCollapse('["General"]')
    const setSpy = vi.spyOn(ipc.commands, 'settingsSet')
    const wrapper = mount(Harness)
    mounted.push(wrapper)
    await flushPromises()
    const ui = (wrapper.vm as unknown as { ui: ReturnType<typeof useMatrixUi> }).ui
    expect([...ui.collapsedSectionIds.value]).toEqual(['General'])
    expect(setSpy.mock.calls).toHaveLength(0)
  })

  it('a fresh bridge over the persisted world adopts what the last one saved — the restart', async () => {
    const first = mount(Harness)
    mounted.push(first)
    await flushPromises()
    const firstUi = (first.vm as unknown as { ui: ReturnType<typeof useMatrixUi> }).ui
    firstUi.collapsedSectionIds.value = new Set(['General', 'Deployment'])
    await flushPromises()
    expect(storedCollapse()).toBe('["General","Deployment"]')
    first.unmount()

    // The restart: the process's state is gone — the mock world is
    // rebuilt around the PERSISTED row only, and a fresh owner + bridge
    // (a fresh Pinia: no store carries over) must adopt it.
    setActivePinia(createPinia())
    resetMockState(PROFILE)
    seedStoredCollapse('["General","Deployment"]')
    const second = mount(Harness)
    mounted.push(second)
    await flushPromises()
    const secondUi = (second.vm as unknown as { ui: ReturnType<typeof useMatrixUi> }).ui
    expect([...secondUi.collapsedSectionIds.value]).toEqual(['General', 'Deployment'])
  })

  it('a toggle during the load flight outranks the stored set', async () => {
    seedStoredCollapse('["Stored"]')
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const realGet = mockCommands.settingsGet
    vi.spyOn(ipc.commands, 'settingsGet').mockImplementation(
      () => gate.then(() => realGet()) as ReturnType<typeof realGet>,
    )
    const wrapper = mount(Harness)
    mounted.push(wrapper)
    await flushPromises()
    const ui = (wrapper.vm as unknown as { ui: ReturnType<typeof useMatrixUi> }).ui
    // The user collapses a section while the read is still in flight.
    ui.collapsedSectionIds.value = new Set(['Toggled'])
    release()
    await flushPromises()
    // The settled read's stored set is NOT re-applied over the user's
    // live state (the touched arm — D-394's load posture).
    expect([...ui.collapsedSectionIds.value]).toEqual(['Toggled'])
  })

  it('a toggled-during-flight state persists over the stored one', async () => {
    seedStoredCollapse('["Stored"]')
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const realGet = mockCommands.settingsGet
    vi.spyOn(ipc.commands, 'settingsGet').mockImplementation(
      () => gate.then(() => realGet()) as ReturnType<typeof realGet>,
    )
    const wrapper = mount(Harness)
    mounted.push(wrapper)
    await flushPromises()
    const ui = (wrapper.vm as unknown as { ui: ReturnType<typeof useMatrixUi> }).ui
    ui.collapsedSectionIds.value = new Set(['Toggled'])
    release()
    await flushPromises()
    // The next save composes from the settled values and carries the
    // LIVE set — the wire converges on the user's state, not the
    // flight's snapshot.
    ui.collapsedSectionIds.value = new Set(['Toggled', 'Second'])
    await flushPromises()
    expect(storedCollapse()).toBe('["Toggled","Second"]')
  })
})
