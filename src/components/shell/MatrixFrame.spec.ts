// The UI-012 empty states of the matrix region (T-152, MAIN-010): a
// component test per state, mounted with the empty data driven
// through the frame's props — the seed stays out of this spec on
// purpose (floating-layers.spec.ts's local-fixture pattern): the
// fixtures below are minimal, controlled row lists, so the D-14
// heading-visibility rule is asserted exactly and independently of
// the demo seed's growth.
//
// The oracles are the spec literals, not the implementation:
// UI-012's action labels ("Add project", "Scan folder", "New
// instruction") and the reference's message texts (docs/prototype/
// index.html #empty-state: "No instructions match the current
// search."; the skeleton's existing "No instructions yet."). The
// precedence order the spec leaves open (no projects > no
// instructions > empty search) is D-259's recorded reading, pinned
// here by the state each mount actually shows.
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import MatrixFrame from './MatrixFrame.vue'
import { i18n } from '../../i18n'
import type { Assignment, AssignmentMatrix, LibraryRow } from '../../stores/library/types'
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

/** A minimal controlled library: two top-level sections, one nested. */
const library: readonly LibraryRow[] = [
  { kind: 'heading', name: 'General', depth: 0 },
  { kind: 'heading', name: 'Communication', depth: 1 },
  {
    kind: 'instruction',
    name: 'Language of responses',
    depth: 2,
    text: 'English.',
    hidden: false,
    variants: [],
  },
  {
    kind: 'instruction',
    name: 'Response tone',
    depth: 2,
    text: 'Neutral.',
    hidden: false,
    variants: [],
  },
  {
    kind: 'instruction',
    name: 'Naming',
    depth: 2,
    text: 'camelCase.',
    hidden: false,
    variants: [],
  },
  { kind: 'heading', name: 'Git Workflow', depth: 0 },
  {
    kind: 'instruction',
    name: 'Commit messages',
    depth: 1,
    text: 'Imperative.',
    hidden: false,
    variants: [],
  },
]

/**
 * A "not assigned" cell for every instruction × project pair: the row
 * components read `assignments[row.name][project.name]` directly, so
 * a missing cell is a crash, not a rendered empty cell.
 */
const assignmentsFor = (
  rows: readonly LibraryRow[],
  projects: readonly Project[],
): AssignmentMatrix => {
  const matrix: Record<string, Record<string, Assignment>> = {}
  for (const row of rows) {
    if (row.kind !== 'instruction') continue
    matrix[row.name] = {}
    for (const project of projects) {
      matrix[row.name][project.name] = { state: 'none', dirty: false }
    }
  }
  return matrix
}

const solo = project('EunomiaSync')

// Each test's wrappers, unmounted in afterEach — a failed assertion
// must not leak mounted components into the next test (the
// floating-layers.spec.ts pattern; a test may mount several frames).
const mounted: VueWrapper[] = []
const mountFrame = (props: {
  projects: readonly Project[]
  rows: readonly LibraryRow[]
  assignments: AssignmentMatrix
  searchQuery?: string
}): VueWrapper => {
  const frame = mount(MatrixFrame, { global: { plugins: [i18n] }, props })
  mounted.push(frame)
  return frame
}

afterEach(() => {
  for (const frame of mounted.splice(0)) frame.unmount()
})

const visibleRowNames = (mounted: VueWrapper): string[] =>
  mounted.findAll('.matrix tbody tr').map((row) => row.text())

describe('MatrixFrame empty states (T-152, UI-012)', () => {
  it('shows the no-projects state with the "Add project" and "Scan folder" buttons', () => {
    const frame = mountFrame({ projects: [], rows: [], assignments: {} })
    const state = frame.find('.empty-state')
    expect(state.exists()).toBe(true)
    expect(state.text()).toContain('No projects yet.')
    // UI-012's literal pair, in the spec's order.
    expect(state.findAll('button').map((button) => button.text())).toEqual([
      'Add project',
      'Scan folder',
    ])
    expect(state.text()).not.toContain('New instruction')
  })

  it('emits add-project from the Add button; the Scan button stays a stub (T-157)', async () => {
    // The shell owns the manual-add flow (T-157): a bare mount without
    // a listener renders the same buttons, and the emit contract is
    // what the shell binds to. The pin tells the buttons APART (the
    // round-1 review's P3-1): the Add emits exactly once, the Scan's
    // click changes nothing (there is no scan emit for a consumer to
    // bind).
    const frame = mountFrame({ projects: [], rows: [], assignments: {} })
    const buttons = frame.findAll('.empty-actions button')
    await buttons[0]!.trigger('click')
    expect(frame.emitted('add-project')).toHaveLength(1)
    await buttons[1]!.trigger('click')
    expect(frame.emitted('add-project')).toHaveLength(1)
  })

  it('keeps the no-projects state over a non-empty library — no rows without columns', () => {
    // D-259's precedence reading: a matrix without project columns
    // cannot render, whatever the library holds; the onboarding pair
    // is the only way out.
    const frame = mountFrame({ projects: [], rows: library, assignments: {} })
    expect(frame.find('.empty-state').text()).toContain('No projects yet.')
    expect(frame.findAll('.matrix tbody tr')).toHaveLength(0)
  })

  it('shows the no-instructions state with the "New instruction" button', () => {
    const frame = mountFrame({ projects: [solo], rows: [], assignments: {} })
    const state = frame.find('.empty-state')
    expect(state.exists()).toBe(true)
    expect(state.text()).toContain('No instructions yet.')
    expect(state.findAll('button').map((button) => button.text())).toEqual(['New instruction'])
    expect(state.text()).not.toContain('Add project')
  })

  it('keeps the no-instructions state over an active search — nothing to search yet', () => {
    // D-259's precedence reading: an empty library is the
    // no-instructions state even mid-search; "no match" would lie
    // about a library that cannot match anything.
    const frame = mountFrame({ projects: [solo], rows: [], assignments: {}, searchQuery: 'x' })
    expect(frame.find('.empty-state').text()).toContain('No instructions yet.')
    expect(frame.find('.empty-state').text()).not.toContain('match the current search')
  })

  it('keys "no instructions" on instruction rows — a headings-only library shows it', () => {
    // UI-012's literal ("no instructions"), D-259's reading taken on
    // review: a library of bare sections has no instructions to offer
    // and the state owns the region.
    const headingsOnly: readonly LibraryRow[] = [
      { kind: 'heading', name: 'General', depth: 0 },
      { kind: 'heading', name: 'Git Workflow', depth: 0 },
    ]
    const frame = mountFrame({ projects: [solo], rows: headingsOnly, assignments: {} })
    expect(frame.find('.empty-state').text()).toContain('No instructions yet.')
    expect(frame.findAll('.empty-state button').map((button) => button.text())).toEqual([
      'New instruction',
    ])
    expect(frame.findAll('.matrix tbody tr')).toHaveLength(0)
  })

  it('shows the empty-search state — message only, no rows, no action buttons', () => {
    const frame = mountFrame({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
      searchQuery: 'zzz nothing matches this',
    })
    const state = frame.find('.empty-state')
    expect(state.exists()).toBe(true)
    // The reference's literal (docs/prototype/index.html #empty-state).
    expect(state.text()).toContain('No instructions match the current search.')
    expect(state.findAll('button')).toHaveLength(0)
    expect(frame.findAll('.matrix tbody tr')).toHaveLength(0)
  })

  it('the search keeps a heading only while a descendant instruction matches (D-14)', () => {
    const frame = mountFrame({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
      searchQuery: 'response tone',
    })
    expect(frame.find('.empty-state').exists()).toBe(false)
    expect(visibleRowNames(frame)).toEqual(['General', 'Communication', 'Response tone'])
  })

  it('matches instruction names partially and case-insensitively', () => {
    const frame = mountFrame({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
      searchQuery: 'COMMIT',
    })
    expect(visibleRowNames(frame)).toEqual(['Git Workflow', 'Commit messages'])
  })

  it('assigns an instruction to its nearest preceding shallower heading (D-14)', () => {
    // The row list violates the depth grammar the seed follows (the
    // "Naming" instruction sits at depth 1 after a depth-1 heading):
    // the walk must still keep the D-14 iff — "Communication" has no
    // matching descendant and hides, "Naming" belongs to "General".
    const depthViolating: readonly LibraryRow[] = [
      { kind: 'heading', name: 'General', depth: 0 },
      { kind: 'heading', name: 'Communication', depth: 1 },
      {
        kind: 'instruction',
        name: 'Response tone',
        depth: 2,
        text: 'Neutral.',
        hidden: false,
        variants: [],
      },
      {
        kind: 'instruction',
        name: 'Naming',
        depth: 1,
        text: 'camelCase.',
        hidden: false,
        variants: [],
      },
    ]
    const frame = mountFrame({
      projects: [solo],
      rows: depthViolating,
      assignments: assignmentsFor(depthViolating, [solo]),
      searchQuery: 'naming',
    })
    expect(visibleRowNames(frame)).toEqual(['General', 'Naming'])
  })

  it('treats a blank query as no search — every row renders, no state', () => {
    const frame = mountFrame({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
      searchQuery: '   ',
    })
    expect(frame.find('.empty-state').exists()).toBe(false)
    expect(frame.findAll('.matrix tbody tr')).toHaveLength(library.length)
  })

  it('renders no state while the library and the projects are present', () => {
    const frame = mountFrame({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
    })
    expect(frame.find('.empty-state').exists()).toBe(false)
    expect(frame.findAll('.matrix tbody tr')).toHaveLength(library.length)
  })

  it('keeps one persistent live region — empty at rest, the state message while a state shows', () => {
    // The house pattern (SyncPanel's progress hint): the region
    // mounts for the frame's whole life — a region inserted together
    // with its message is not a reliable announcement (D-259). At
    // rest it is empty; each state fills it with that state's
    // message — all four fillings pinned (review round 2, P3-2: the
    // library states' branches otherwise unverified).
    const steady = mountFrame({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
    })
    const region = steady.find('main > p[aria-live="polite"]')
    expect(region.exists()).toBe(true)
    expect(region.text()).toBe('')

    const noProjects = mountFrame({ projects: [], rows: [], assignments: {} })
    expect(noProjects.find('main > p[aria-live="polite"]').text()).toBe('No projects yet.')

    const noInstructions = mountFrame({ projects: [solo], rows: [], assignments: {} })
    expect(noInstructions.find('main > p[aria-live="polite"]').text()).toBe('No instructions yet.')

    const searching = mountFrame({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
      searchQuery: 'zzz nothing matches this',
    })
    expect(searching.find('main > p[aria-live="polite"]').text()).toBe(
      'No instructions match the current search.',
    )
    // The visible copy carries no live role of its own — the region
    // is the announcement, the box is the sighted text.
    expect(searching.find('.empty-state p').attributes('aria-live')).toBeUndefined()
  })
})
