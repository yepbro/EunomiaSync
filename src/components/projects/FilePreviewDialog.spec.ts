// The file-preview window's component pins (T-359, MAIN-033, UI-002,
// SEC-005/D-15) — the card's acceptance over the REAL mock IPC: the
// window opens on the payload's project id and renders the wire's own
// answer — the target path and the `markdown_preview` output of the
// `project_build_preview` text (the M2 ruling: no dialog-side block
// renderer, so the body IS the sanitized pipeline's markup); an empty
// column (the build text is empty, D-240) shows the note instead of an
// empty document; a refused read speaks through the error region and
// claims nothing (the D-308 envelope split); the D-15 warnings ride
// the composite. The ORACLE is the wire, never a re-derivation: every
// happy-path expectation is read from `projectBuildPreview` /
// `markdownPreview` BEFORE the window mounts, so a mock or a dialog
// drift reddens the pin either way. The monospace fact is
// source-pinned (happy-dom has no layout — the UI-023 precedent).
// Vitest runs against the mock IPC backend (vite.config.ts's env), so
// `ipc.commands` IS the mock here.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
// @ts-expect-error node builtins are not part of the src tsconfig
// project (it declares no node types; the floating-owner.spec
// pattern). At runtime vitest runs in Node, so the import resolves.
import { readFileSync } from 'node:fs'
import FilePreviewDialog from './FilePreviewDialog.vue'
import type { AppDialogs } from '../ui/app-dialogs'
import { useDialog, type Dialog } from '../ui/useDialog'
import { i18n } from '../../i18n'
import { ipc } from '../../ipc'
import { mockState, resetMockState } from '../../ipc/mock/state'
import type { MockAssignmentRow } from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'

/** A tiny world: one active project, two instructions (one under a
 * heading), NO assignments — the resting world is an EMPTY column
 * (the note arm); the content tests state their own assignment pairs
 * (the §5.7 posture, the header battery's). */
const PROFILE: FixtureProfile = {
  seed: 359,
  projects: 1,
  instructions: 2,
  headings: 1,
  assignments: 0,
  archivedProjects: 0,
  variantsPerInstruction: 1,
  exclusions: 0,
}

type PreviewDialog = Dialog<
  AppDialogs['projects.preview']['payload'],
  AppDialogs['projects.preview']['result']
>

const mounted: VueWrapper[] = []

const projectIdOf = (): string => {
  const project = mockState().projects.find((candidate) => candidate.state === 'active')
  if (project === undefined) throw new Error('world has no active project')
  return project.id
}

const instructionRowOf = (): MockAssignmentRow['instructionId'] => {
  const row = mockState().library.find((item) => item.kind === 'instruction')
  if (row === undefined || row.kind !== 'instruction') {
    throw new Error('world has no instruction row')
  }
  return row.id
}

/** Stamps the world's assignments (the §5.7 posture). */
const STAMP = '2026-11-29T00:00:00.000Z'

/** Seeds one variant assignment for the world's project. */
const seedVariantAssignment = (
  projectId: string,
  instructionId: string,
  variantId: string,
): void => {
  mockState().assignments.push({
    projectId,
    instructionId,
    target: { kind: 'variant', value: variantId },
    createdAt: STAMP,
    updatedAt: STAMP,
  })
}

/** Mounts the window open over the given payload (the showcase's own
 * posture: useDialog + the payload, the window fetches on mount). */
const mountWindow = (
  payload: AppDialogs['projects.preview']['payload'],
): {
  wrapper: VueWrapper
  dialog: PreviewDialog
} => {
  const dialog = useDialog<
    AppDialogs['projects.preview']['payload'],
    AppDialogs['projects.preview']['result']
  >()
  dialog.show(payload)
  const wrapper = mount(FilePreviewDialog, {
    props: { dialog },
    global: { plugins: [i18n] },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return { wrapper, dialog }
}

/** Drains the macrotask queue until the predicate holds (the house
 * settle idiom): a settled answer IS the fetch's install. */
async function settleUntil(predicate: () => boolean): Promise<void> {
  for (let round = 0; round < 100; round += 1) {
    await flushPromises()
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error('the window did not settle within the drain bound')
}

/** The readSource indirection is load-bearing (the MatrixGrid.spec
 * pattern): vite statically rewrites a literal `new URL('<literal>',
 * import.meta.url)` into an asset reference. */
const readSource = (relative: string): string =>
  readFileSync(new URL(relative, import.meta.url), 'utf8')

beforeEach(() => {
  resetMockState(PROFILE)
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

describe('the file-preview window (T-359, MAIN-033)', () => {
  it('renders the wire path and the wire-rendered markdown — the pipeline IS the body', async () => {
    // The oracle first: the wire's own answers over a stated
    // assignment (the variant content carries markdown the mock's
    // sanitizer renders — a fenced block and a paragraph line).
    const projectId = projectIdOf()
    const instructionId = instructionRowOf()
    const instruction = mockState().library.find(
      (item) => item.kind === 'instruction' && item.id === instructionId,
    )
    if (instruction === undefined || instruction.kind !== 'instruction') {
      throw new Error('world has no instruction row')
    }
    const main = instruction.variants.find((variant) => variant.isMain)
    if (main === undefined) throw new Error('world instruction has no main variant')
    main.content = 'Preview body line\n```ts\nconst x = 1\n```'
    seedVariantAssignment(projectId, instructionId, main.id)

    const build = await ipc.commands.projectBuildPreview(projectId)
    const preview = await ipc.commands.markdownPreview(build.text, 'build_preview')
    // The precondition is the fixture's honesty: a non-empty build
    // (the content arm, never the note arm).
    expect(build.text).not.toBe('')

    const { wrapper } = mountWindow({ projectId })
    await settleUntil(() => wrapper.find('.fp-path').exists())
    // The size hook the monospace rule keys on (the round-1 P3-1):
    // the lg modal class is on the dialog root — a size change reddens
    // together with the css pin below.
    expect(wrapper.find('dialog.modal-lg').exists()).toBe(true)
    // The path: the wire's own §9.4 spelling, verbatim (MAIN-033's
    // monospace line — the styling is the css pin below).
    expect(wrapper.get('.fp-path').text()).toBe(build.target_path)
    // The content: markdown_preview's answer IS the body markup (the
    // M2 oracle — an own block renderer would produce different
    // markup from the same text, and raw text would not be markup).
    // `element.innerHTML` (the sanitized answer verbatim), not the
    // wrapper's outer html.
    expect(wrapper.get('.ie-preview').element.innerHTML).toBe(preview.html)
    // The note must not render next to real content.
    expect(wrapper.find('.fp-note').exists()).toBe(false)
  })

  it('an empty column shows the note instead of an empty document', async () => {
    // The resting world: no assignments — the wire's build text is
    // empty (D-240: empty text, path still answered).
    const projectId = projectIdOf()
    const build = await ipc.commands.projectBuildPreview(projectId)
    expect(build.text).toBe('')

    const { wrapper } = mountWindow({ projectId })
    await settleUntil(() => wrapper.find('.fp-note').exists())
    // The note is the spec's sentence; the document does not render.
    expect(wrapper.get('.fp-note').text()).toBe(i18n.global.t('projects.preview.emptyNote'))
    expect(wrapper.find('.ie-preview').exists()).toBe(false)
    // The path stays answered next to the note (D-240).
    expect(wrapper.get('.fp-path').text()).toBe(build.target_path)
  })

  it('a refused read speaks in the error region and claims nothing', async () => {
    const { wrapper } = mountWindow({ projectId: 'no-such-project' })
    await settleUntil(() => wrapper.find('.modal-error').exists())
    // The envelope is the E_VALIDATION refusal's region (UI-011); no
    // body claim renders over a failed read (the D-308 split).
    expect(wrapper.find('.fp-path').exists()).toBe(false)
    expect(wrapper.find('.fp-note').exists()).toBe(false)
    expect(wrapper.find('.ie-preview').exists()).toBe(false)
  })

  it('a NON-envelope rejection claims nothing — no empty success, no error region', async () => {
    // The wiring-bug class (the facade's guard returns null): the
    // FACT gate (loadFailed) must hold the body even though no
    // envelope exists to render — an empty path line would be a lie
    // of a successful preview (the round-1 P1-1). The rejection is a
    // plain microtask: the double drain settles the catch for sure.
    const spy = vi
      .spyOn(ipc.commands, 'projectBuildPreview')
      .mockRejectedValueOnce(new Error('wiring bug: not an envelope'))
    const { wrapper } = mountWindow({ projectId: projectIdOf() })
    await flushPromises()
    await flushPromises()
    expect(spy).toHaveBeenCalledOnce()
    expect(wrapper.find('.fp-path').exists()).toBe(false)
    expect(wrapper.find('.fp-note').exists()).toBe(false)
    expect(wrapper.find('.ie-preview').exists()).toBe(false)
    expect(wrapper.find('.modal-error').exists()).toBe(false)
  })

  it('nothing renders before the wire has spoken — the pre-settle gate', async () => {
    // The gated fetch (the sibling's pin shape): hold the read in
    // flight and assert the first render claims nothing (deleting
    // `settled &&` from the gate reddens exactly this arm).
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const original = ipc.commands.projectBuildPreview.bind(ipc.commands)
    vi.spyOn(ipc.commands, 'projectBuildPreview').mockImplementationOnce(async (id: string) => {
      await gate
      return original(id)
    })
    const { wrapper } = mountWindow({ projectId: projectIdOf() })
    await flushPromises()
    expect(wrapper.find('.fp-path').exists()).toBe(false)
    expect(wrapper.find('.fp-note').exists()).toBe(false)
    expect(wrapper.find('.ie-preview').exists()).toBe(false)
    expect(wrapper.find('.modal-error').exists()).toBe(false)
    release?.()
    await settleUntil(() => wrapper.find('.fp-path').exists())
    expect(wrapper.get('.fp-path').text()).not.toBe('')
  })

  it('the D-15 warnings ride the composite into the window', async () => {
    // An unclosed code fence in the assigned variant's text — the
    // mock's sanitizer warns `unclosed_code_fence` (the D-15
    // non-blocking set), and the window shows the warnings block.
    const projectId = projectIdOf()
    const instructionId = instructionRowOf()
    const instruction = mockState().library.find(
      (item) => item.kind === 'instruction' && item.id === instructionId,
    )
    if (instruction === undefined || instruction.kind !== 'instruction') {
      throw new Error('world has no instruction row')
    }
    const main = instruction.variants.find((variant) => variant.isMain)
    if (main === undefined) throw new Error('world instruction has no main variant')
    main.content = '```ts\nnever closed'
    seedVariantAssignment(projectId, instructionId, main.id)

    const preview = await ipc.commands.markdownPreview(
      (await ipc.commands.projectBuildPreview(projectId)).text,
      'build_preview',
    )
    // The precondition: the world really warns (a silent world would
    // make the pin vacuous).
    expect(preview.warnings.length).toBeGreaterThan(0)

    const { wrapper } = mountWindow({ projectId })
    await settleUntil(() => wrapper.find('.ie-warnings').exists())
    expect(wrapper.get('.ie-warnings-list').attributes('hidden')).toBeUndefined()
  })

  it('the path line is monospace at the source (happy-dom has no layout)', () => {
    // The EFFECTIVE rule's home (the UI-023 source-pin precedent).
    const css = readSource('./file-preview.css')
    expect(/\.modal-lg \.fp-path \{[^}]*font-family:[^;]*monospace/.test(css)).toBe(true)
  })

  it('the payload lands — the window reads the addressed project, not a default', async () => {
    // The falsifiable seam: the payload's id drives the fetch, so a
    // window mounted over an ARCHIVED id is the refusal arm (the
    // active-only read, D-240) — an id-blind window would render the
    // world's first project instead.
    const active = mockState().projects.find((candidate) => candidate.state === 'active')
    if (active === undefined) throw new Error('world has no active project')
    const archivedId = `${active.id}-archived-twin`
    mockState().projects.push({ ...active, id: archivedId, state: 'archived' })

    const { wrapper } = mountWindow({ projectId: archivedId })
    await settleUntil(() => wrapper.find('.modal-error').exists())
    expect(wrapper.find('.fp-path').exists()).toBe(false)
  })
})
