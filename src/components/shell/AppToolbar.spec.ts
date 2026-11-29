// The toolbar's two live controls over the matrix's UI-state owner
// (T-180/D-316): the search input (D-14 — typing lands in
// `searchQuery`; the grid's slice consumes it) and the project filter
// select (the demo's column rule — a chosen project shows ONLY its
// own column, so the owner's `hiddenProjectIds` takes all the OTHERS;
// "All projects" takes the empty set). The owner is INJECTED (T-153's
// single-owner rule): these tests mount through the provider harness
// and hold the very instance the toolbar writes, asserting the write
// path both ways (control → ref, ref → control).
//
// The Ctrl/Cmd+F focus seam is T-151's (useShortcuts.spec.ts pins it
// at the shell); the Show hidden toggle is T-181's card — neither is
// this file's subject.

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

const mountToolbar = (projects: readonly Project[]): VueWrapper => {
  const owner = useMatrixUi()
  ui = owner
  const wrapper = mount(AppToolbar, {
    global: { plugins: [i18n], provide: { [matrixUiKey]: owner } },
    props: { projects, hiddenCount: 0, selectedCount: 0 },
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
