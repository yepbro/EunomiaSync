// The matrix REGION (T-363, slimmed by T-169): MatrixFrame is the
// shell's <main> region and layout only — the container (the
// virtualized grid, the empty states, the search slice, the live
// region, the floating-layer owner) lives in matrix/MatrixGrid.vue
// (the L3/H2 ruling) and carries its own spec. What remains to pin
// here is the region's contract with the app shell: the main
// landmark with its accessible name, the region box that does not
// scroll (the grid element is the scroller and the focus target),
// the prop passthrough into the grid, and the add-project re-emit
// the shell's manual-add flow binds to (T-157).
//
// The oracles are the spec literals and the region's own facts; the
// grid's behavior is MatrixGrid.spec.ts's.
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import MatrixFrame from './MatrixFrame.vue'
import { i18n } from '../../i18n'
import { matrixUiKey, useMatrixUi } from '../../stores/matrix/ui'
import { createMatrixActions, matrixActionsKey } from '../../stores/matrix/actions'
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

/** A minimal controlled library: two sections, two instructions. */
const library: readonly LibraryRow[] = [
  { kind: 'heading', name: 'General', depth: 0 },
  {
    kind: 'instruction',
    name: 'Language of responses',
    depth: 1,
    text: 'English.',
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

const mounted: VueWrapper[] = []

const mountFrame = (props: {
  projects: readonly Project[]
  rows: readonly LibraryRow[]
  assignments: AssignmentMatrix
}): VueWrapper => {
  const frame = mount(MatrixFrame, {
    // The actions owner rides the mount options (the App.vue posture —
    // in the shell App provides it above the frame): the grid's
    // actions inject is deliberately nullable, so a bare mount works
    // but warns per rendered cell (the D-336 flood's source). The
    // region's contract never dispatches and these mounts carry no
    // served ids — and the owner is mostly LIVE (its sends run
    // through the real stores; only the unwired shapes throw), which
    // is exactly why nothing here may reach it.
    global: {
      plugins: [i18n],
      provide: { [matrixUiKey]: useMatrixUi(), [matrixActionsKey]: createMatrixActions() },
    },
    props,
  })
  mounted.push(frame)
  return frame
}

afterEach(() => {
  for (const frame of mounted.splice(0)) frame.unmount()
})

describe('MatrixFrame: the shell region (T-169 slimming)', () => {
  it('renders the main landmark with the region label — and nothing else but the grid', () => {
    const frame = mountFrame({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
    })
    const region = frame.find('main.matrix-wrap')
    expect(region.exists()).toBe(true)
    expect(region.attributes('aria-label')).toBe('Assignment matrix')
    // The region is not focusable and does not scroll: the grid inside
    // is the scroller and the WAI-ARIA focus target (the T-169
    // reading — one focusable box, the grid).
    expect(region.attributes('tabindex')).toBeUndefined()
    const grid = region.find('[role="grid"]')
    expect(grid.exists()).toBe(true)
    expect(grid.attributes('tabindex')).toBe('0')
    // The region's children: the grid, the live region and (in the
    // data case) nothing else visible.
    expect(region.findAll('.empty-state')).toHaveLength(0)
  })

  it('passes the rows through to the grid (the search travels no prop since T-180)', () => {
    const frame = mountFrame({
      projects: [solo],
      rows: library,
      assignments: assignmentsFor(library, [solo]),
    })
    // Without a query every row renders (the unmeasured fallback's
    // bounded window covers the small fixture). The search query is
    // the UI-state owner's business (injectMatrixUi in the grid,
    // D-316) — the frame forwards only the data props; the search's
    // visible behavior is pinned in MatrixGrid.spec.ts and App.spec.ts.
    const names = (): string[] => frame.findAll('.grid-body [role="row"]').map((row) => row.text())
    expect(names()).toEqual(library.map((row) => row.name))
  })

  it('re-emits add-project from the grid’s empty state to the shell (T-157)', async () => {
    const frame = mountFrame({ projects: [], rows: [], assignments: {} })
    await frame.findAll('.empty-actions button')[0]!.trigger('click')
    expect(frame.emitted('add-project')).toHaveLength(1)
  })
})
