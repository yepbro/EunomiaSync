// The toolbar's live controls over the matrix's UI-state owner
// (T-180/D-316: the search input — typing lands in `searchQuery`, the
// grid's slice consumes it — and the project filter select, the demo's
// column rule: a chosen project shows ONLY its own column, so the
// owner's `hiddenProjectIds` takes all the OTHERS; "All projects"
// takes the empty set. T-181/D-321: the Show hidden checkbox — the
// owner's `showHidden` — plus the count chip, the serving layer's
// number). The owner is INJECTED (T-153's single-owner rule): these
// tests mount through the provider harness and hold the very instance
// the toolbar writes, asserting the write path both ways (control →
// ref, ref → control).
//
// The Ctrl/Cmd+F focus seam is T-151's (useShortcuts.spec.ts pins it
// at the shell).

import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import AppToolbar from './AppToolbar.vue'
import { i18n } from '../../i18n'
import { matrixUiKey, useMatrixUi, type MatrixUi } from '../../stores/matrix/ui'
import type { Project } from '../../stores/projects/types'

const project = (name: string): Project => ({
  name,
  label: 'EUNOMI',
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

const mounted: VueWrapper[] = []

// The owner the toolbar adopts — created per mount and handed to
// `global.provide` (VTU passes symbol keys to app.provide), held in
// the module variable so the tests assert the write path and drive
// the refs the way the grid reads them.
let ui: MatrixUi | null = null

const mountToolbar = (projects: readonly Project[], hiddenCount = 0): VueWrapper => {
  const owner = useMatrixUi()
  ui = owner
  const wrapper = mount(AppToolbar, {
    global: { plugins: [i18n], provide: { [matrixUiKey]: owner } },
    props: { projects, hiddenCount, selectedCount: 0 },
  })
  mounted.push(wrapper)
  return wrapper
}

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

describe('AppToolbar: the search input adopts the owner (D-14, D-316)', () => {
  it('typing lands in searchQuery verbatim; clearing empties it', async () => {
    const wrapper = mountToolbar([project('alpha')])
    await wrapper.get('input#search').setValue('commit')
    expect(ui!.searchQuery.value).toBe('commit')
    // The raw typed value rides the state (the grid trims and
    // lower-cases for matching — the landed semantics).
    await wrapper.get('input#search').setValue('  Naming  ')
    expect(ui!.searchQuery.value).toBe('  Naming  ')
    await wrapper.get('input#search').setValue('')
    expect(ui!.searchQuery.value).toBe('')
  })

  it('the value flows back out — an out-of-band write reaches the input', async () => {
    const wrapper = mountToolbar([project('alpha')])
    ui!.searchQuery.value = 'tone'
    await wrapper.vm.$nextTick()
    expect((wrapper.get('input#search').element as HTMLInputElement).value).toBe('tone')
  })
})

describe('AppToolbar: the project filter adopts the owner (D-14, D-316)', () => {
  it('at rest the select shows All projects', () => {
    const wrapper = mountToolbar([project('alpha'), project('beta')])
    expect((wrapper.get('select#proj-filter').element as HTMLSelectElement).value).toBe('all')
    // (The owner's empty-at-rest default is ui.spec.ts's pin; asserting
    // it again against a fresh owner would be tautological — the
    // round-1 audit's note.)
  })

  it('choosing a project conceals all the OTHERS — never the chosen one', async () => {
    const wrapper = mountToolbar([project('alpha'), project('beta'), project('gamma')])
    await wrapper.get('select#proj-filter').setValue('beta')
    const hidden = ui!.hiddenProjectIds.value
    expect(hidden.has('beta')).toBe(false)
    expect(hidden.has('alpha')).toBe(true)
    expect(hidden.has('gamma')).toBe(true)
    // The select shows the chosen project (the derived value's second
    // arm — exactly one project un-concealed).
    expect((wrapper.get('select#proj-filter').element as HTMLSelectElement).value).toBe('beta')
  })

  it('choosing All projects empties the set — every column shows again', async () => {
    const wrapper = mountToolbar([project('alpha'), project('beta')])
    await wrapper.get('select#proj-filter').setValue('beta')
    expect(ui!.hiddenProjectIds.value.size).toBe(1)
    await wrapper.get('select#proj-filter').setValue('all')
    expect(ui!.hiddenProjectIds.value.size).toBe(0)
  })

  it('choosing B after A REWRITES the set — never merges (round-1 P3-4)', async () => {
    const wrapper = mountToolbar([project('alpha'), project('beta'), project('gamma')])
    await wrapper.get('select#proj-filter').setValue('alpha')
    expect([...ui!.hiddenProjectIds.value].sort()).toEqual(['beta', 'gamma'])
    // The second choice replaces the set wholesale: only "alpha" is
    // un-concealed now, "beta" has joined the concealed.
    await wrapper.get('select#proj-filter').setValue('beta')
    const hidden = ui!.hiddenProjectIds.value
    expect(hidden.size).toBe(2)
    expect(hidden.has('alpha')).toBe(true)
    expect(hidden.has('beta')).toBe(false)
    expect(hidden.has('gamma')).toBe(true)
  })

  it('the set reconciles with a shrinking served list (round-1 P3-3)', async () => {
    const served = [project('alpha'), project('beta')]
    const wrapper = mountToolbar(served)
    // The filter conceals "alpha"; "beta" is the shown one.
    await wrapper.get('select#proj-filter').setValue('beta')
    expect(ui!.hiddenProjectIds.value.has('alpha')).toBe(true)
    // The SHOWN project leaves the list (archive/remove elsewhere):
    // keeping {alpha} would conceal the only surviving column while
    // the select claims "All" — the demo's own fallback (it re-reads
    // the options and shows everything) empties the set, and the
    // select's "All" becomes true.
    await wrapper.setProps({ projects: [project('alpha')] })
    expect(ui!.hiddenProjectIds.value.size).toBe(0)
    expect((wrapper.get('select#proj-filter').element as HTMLSelectElement).value).toBe('all')
    // A merely-stale token prunes without disturbing the live ones:
    // concealing {beta, gamma} over a list that loses "gamma" leaves
    // {beta} — the surviving concealment stands.
    const wide = [project('alpha'), project('beta'), project('gamma')]
    await wrapper.setProps({ projects: wide })
    await wrapper.get('select#proj-filter').setValue('alpha')
    expect([...ui!.hiddenProjectIds.value].sort()).toEqual(['beta', 'gamma'])
    await wrapper.setProps({ projects: [project('alpha'), project('beta')] })
    expect([...ui!.hiddenProjectIds.value]).toEqual(['beta'])
    expect((wrapper.get('select#proj-filter').element as HTMLSelectElement).value).toBe('alpha')
  })

  it('a set written out-of-band round-trips into the derived value', async () => {
    const wrapper = mountToolbar([project('alpha'), project('beta')])
    // Only "beta" visible: the select derives its second arm.
    ui!.hiddenProjectIds.value = new Set(['alpha'])
    await wrapper.vm.$nextTick()
    expect((wrapper.get('select#proj-filter').element as HTMLSelectElement).value).toBe('beta')
    // Back to rest: the empty set derives "all".
    ui!.hiddenProjectIds.value = new Set()
    await wrapper.vm.$nextTick()
    expect((wrapper.get('select#proj-filter').element as HTMLSelectElement).value).toBe('all')
  })

  it('the options stay the tracked set plus All — a choice never edits the list (the AC)', async () => {
    const tracked = [project('alpha'), project('beta')]
    const wrapper = mountToolbar(tracked)
    const optionValues = (): string[] =>
      wrapper
        .findAll('select#proj-filter option')
        .map((option) => (option.element as HTMLOptionElement).value)
    expect(optionValues()).toEqual(['all', 'alpha', 'beta'])
    await wrapper.get('select#proj-filter').setValue('alpha')
    expect(optionValues()).toEqual(['all', 'alpha', 'beta'])
    // The tracked list itself is untouched by the write.
    expect(tracked.map((project) => project.name)).toEqual(['alpha', 'beta'])
  })
})

describe('AppToolbar: the Show hidden toggle adopts the owner (D-14, T-181/D-321)', () => {
  it('checking lands in showHidden — and nothing else of the owner moves', async () => {
    const wrapper = mountToolbar([project('alpha')], 2)
    await wrapper.get('input#show-hidden').setValue(true)
    expect(ui!.showHidden.value).toBe(true)
    // One ref's write: the filter's other state stays at rest (the
    // toggle is the hidden gate's input, never a second writer).
    expect(ui!.searchQuery.value).toBe('')
    expect(ui!.hiddenProjectIds.value.size).toBe(0)
    expect(ui!.collapsedSectionIds.value.size).toBe(0)
  })

  it('unchecking conceals again — the switch works both ways', async () => {
    const wrapper = mountToolbar([project('alpha')], 2)
    await wrapper.get('input#show-hidden').setValue(true)
    expect(ui!.showHidden.value).toBe(true)
    await wrapper.get('input#show-hidden').setValue(false)
    expect(ui!.showHidden.value).toBe(false)
  })

  it('an out-of-band showHidden write reaches the checkbox', async () => {
    const wrapper = mountToolbar([project('alpha')], 1)
    ui!.showHidden.value = true
    await wrapper.vm.$nextTick()
    expect((wrapper.get('input#show-hidden').element as HTMLInputElement).checked).toBe(true)
    ui!.showHidden.value = false
    await wrapper.vm.$nextTick()
    expect((wrapper.get('input#show-hidden').element as HTMLInputElement).checked).toBe(false)
  })

  it('the count chip renders the served number verbatim and follows it — never recomputed', async () => {
    const wrapper = mountToolbar([project('alpha')], 7)
    // The prop IS the serving layer's number (the served hidden_count
    // in production, D-321's no-recount reading): rendered verbatim.
    expect(wrapper.get('.toggle-count').text()).toBe('7')
    // The number changes where it is served, the chip follows — this
    // component receives no row data to recount from.
    await wrapper.setProps({ hiddenCount: 3 })
    expect(wrapper.get('.toggle-count').text()).toBe('3')
    // The chip renders the LOCALE-formatted number — the same `n()` the
    // words use — so the two cannot disagree at 4+ digits (round-1 P3-1).
    await wrapper.setProps({ hiddenCount: 1234 })
    expect(wrapper.get('.toggle-count').text()).toBe('1,234')
    expect(wrapper.get('.toggle .visually-hidden').text()).toBe('1,234 hidden instructions')
  })

  it('the count is announced in words — the plural forms (the MAIN-026 shape)', async () => {
    const wrapper = mountToolbar([project('alpha')], 2)
    // The bare number is decorative (the badge posture, SyncPanel's);
    // the words carry the count to the reader — and to the screen
    // reader, through the visually-hidden text inside the label.
    expect(wrapper.get('.toggle-count').attributes('aria-hidden')).toBe('true')
    expect(wrapper.get('.toggle .visually-hidden').text()).toBe('2 hidden instructions')
    await wrapper.setProps({ hiddenCount: 1 })
    expect(wrapper.get('.toggle .visually-hidden').text()).toBe('1 hidden instruction')
    await wrapper.setProps({ hiddenCount: 0 })
    expect(wrapper.get('.toggle .visually-hidden').text()).toBe('no hidden instructions')
  })
})

describe('AppToolbar: the selection cluster (T-183, D-347)', () => {
  const mountWithCount = async (count: number): Promise<VueWrapper> => {
    const wrapper = mountToolbar([project('alpha')])
    await wrapper.setProps({ selectedCount: count })
    return wrapper
  }

  it('the chip and the button stay hidden at 0 and appear with a selection', async () => {
    const wrapper = await mountWithCount(0)
    const chip = wrapper.get('.selected-chip')
    const button = wrapper.get('#bulk-assign-btn')
    expect(chip.attributes('hidden')).toBeDefined()
    expect(button.attributes('hidden')).toBeDefined()

    await wrapper.setProps({ selectedCount: 2 })
    expect(chip.attributes('hidden')).toBeUndefined()
    expect(button.attributes('hidden')).toBeUndefined()
    expect(chip.text()).toBe('2 rows selected')
    await wrapper.setProps({ selectedCount: 1 })
    expect(chip.text()).toBe('1 row selected')
  })

  it('the bulk-assign click emits bulk-assign — the shell owns the flow (the entry pin)', async () => {
    const wrapper = await mountWithCount(3)
    await wrapper.get('#bulk-assign-btn').trigger('click')
    expect(wrapper.emitted('bulk-assign')).toHaveLength(1)
    expect(wrapper.emitted('bulk-assign')![0]).toEqual([])
  })
})

// The Settings button's emit (T-435, the D-317 forced-deviation
// follow-up): the Activity button's idiom — the click emits, the
// shell owns the window (App.vue's openSettings seam, the same entry
// the §11.3 Ctrl/Cmd+, row dispatches to). The mounted-shell pin —
// the click opens the live window — lives in App.spec.ts.
describe('AppToolbar: the Settings button (T-435)', () => {
  it('the Settings click emits open-settings — the shell owns the window (the entry pin)', async () => {
    const wrapper = mountToolbar([project('alpha')])
    const settings = wrapper
      .findAll('button')
      .find((button) => button.attributes('aria-label') === 'Settings')
    expect(settings, 'the toolbar Settings button must exist').toBeDefined()
    await settings!.trigger('click')
    expect(wrapper.emitted('open-settings')).toHaveLength(1)
    expect(wrapper.emitted('open-settings')![0]).toEqual([])
  })
})
