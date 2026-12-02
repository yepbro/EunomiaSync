// The bare-mount fallback owner's lifecycle pin (T-368, the round-2
// review's P2-1). The main owner spec (floating-owner.spec.ts) calls
// useFloatingLayer() at module scope, which pre-creates the singleton
// outside any component scope and therefore cannot exercise the lazy
// creation path this file pins: here the FIRST useFloatingLayer()
// call happens inside a bare cell's setup (the no-provider fallback
// in MatrixCell), exactly the DEV-gallery shape.
//
// Under the pre-fix code the lazy `singleton ??= createFloatingLayer()`
// bound the owner's scope teardown to the FIRST consumer's component
// scope: unmounting that first cell closed the SHARED owner — killing
// another bare consumer's open layer with it. The fix builds the
// fallback in a detached effect scope (a root scope, immune to every
// parent), so the singleton lives as long as the module. This test
// is that fix's falsification: break the detached scope and the
// first cell's unmount closes the second cell's open layer.
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick, type AppConfig } from 'vue'
import MatrixCell from './MatrixCell.vue'
import { i18n } from '../../i18n'
import type { Assignment, LibraryInstruction } from '../../stores/library/types'
import type { Project } from '../../stores/projects/types'

const project = (name: string, label: string): Project => ({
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

const instruction: LibraryInstruction = {
  kind: 'instruction',
  name: 'Code style',
  depth: 1,
  text: 'Run the formatter.',
  hidden: false,
  variants: [],
}

const assignment: Assignment = { state: 'main', dirty: false }

/**
 * The bare-mount warning filter (the D-336/T-443 reading): this spec's
 * subject IS the no-provider fallback (the first useFloatingLayer()
 * call inside a bare cell's setup, exactly the DEV-gallery shape), so
 * the mounts cannot take the layer through the mount options. The
 * bare posture is provider-free by design — the cell's actions inject
 * is the other documented nullable one (no ids are carried, so the
 * loudness guard never arms). The handler swallows exactly those two
 * warning classes and re-emits every other diagnostic loudly (a
 * targeted filter, never blanket silence).
 */
const bareMountWarnHandler: AppConfig['warnHandler'] = (msg, _instance, trace) => {
  if (msg.includes('injection "Symbol(eunomia.matrix-floating-layer)" not found')) return
  if (msg.includes('injection "Symbol(eunomia.matrix-actions)" not found')) return
  console.warn(`[Vue warn]: ${msg}\n${trace}`)
}

const mountCell = (proj: Project) =>
  mount(MatrixCell, {
    props: { row: instruction, project: proj, assignment },
    global: { plugins: [i18n], config: { warnHandler: bareMountWarnHandler } },
    attachTo: document.body,
  })

describe('the fallback owner outlives its first bare consumer', () => {
  it('the first cell’s unmount does not close the second cell’s open layer', async () => {
    // A mounts first: under the pre-fix code its setup created the
    // shared fallback owner inside ITS component scope.
    const a = mountCell(project('proj-a', 'A'))
    const b = mountCell(project('proj-b', 'B'))
    await b.find('.cell-icon--eye').trigger('click')
    expect(b.find('.variants-popover').exists()).toBe(true)
    a.unmount()
    await nextTick()
    // The owner must survive its first consumer: B's layer stays.
    expect(b.find('.variants-popover').exists()).toBe(true)
    expect(b.find('.cell-icon--eye').attributes('aria-expanded')).toBe('true')
    b.unmount()
  })
})
