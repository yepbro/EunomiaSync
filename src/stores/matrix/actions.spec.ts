// The matrix actions owner's spec (T-153). The object's contract is its
// SHAPE (one typed object, three sections, ids in the signatures) and
// its LOUDNESS (every unwired action throws — a call reaching a stub is
// a wiring bug, never an inert click). The shape pin fails both ways:
// a dropped action reddens the keys pin, an added one reddens it too,
// so the surface can only grow by editing this contract consciously.
// The behaviors are their cards' (T-170…T-188 and the dialog/IPC
// follow-ups); this card lands the plumbing the review mandated.
//
// The mount pattern is useDialogs.spec.ts's (T-149): a harness that
// creates and provides the owner and EXPOSES it, a probe that injects.

import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h, provide } from 'vue'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import {
  createMatrixActions,
  injectMatrixActions,
  matrixActionsKey,
  type MatrixActions,
} from './actions'

const mounted: VueWrapper[] = []

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

const Harness = defineComponent({
  setup(_, { expose }) {
    const actions = createMatrixActions()
    provide(matrixActionsKey, actions)
    expose({ actions })
    return {}
  },
  template: '<div class="harness"><slot /></div>',
})

const seen: MatrixActions[] = []

const InjectingProbe = defineComponent({
  setup() {
    seen.push(injectMatrixActions())
    return () => h('span', 'probe')
  },
})

const OrphanProbe = defineComponent({
  setup() {
    injectMatrixActions()
    return () => h('span', 'orphan')
  },
})

/** The declared action names per section — the contract's own listing. */
const SECTIONS: Record<keyof MatrixActions, readonly string[]> = {
  cell: [
    'openVariants',
    'assignVariant',
    'removeAssignment',
    'openCustomEditor',
    'clearCustomText',
  ],
  row: ['openEditor', 'hide', 'restore', 'assignToProjects'],
  header: [
    'openSettings',
    'previewFile',
    'assignAllVisible',
    'clearColumn',
    'move',
    'locate',
    'archive',
  ],
}

describe('createMatrixActions (the shape)', () => {
  it('exposes exactly the three sections — cell, row, header', () => {
    const actions = createMatrixActions()
    expect(Object.keys(actions).sort()).toEqual(['cell', 'header', 'row'])
  })

  it('exposes exactly the declared actions per section — no more, no fewer', () => {
    const actions = createMatrixActions()
    for (const section of Object.keys(SECTIONS) as (keyof MatrixActions)[]) {
      expect(Object.keys(actions[section]).sort()).toEqual([...SECTIONS[section]].sort())
    }
  })

  it('every unwired action throws, naming its path — the loudness contract', () => {
    const actions = createMatrixActions()
    for (const section of Object.keys(SECTIONS) as (keyof MatrixActions)[]) {
      for (const action of SECTIONS[section]) {
        const method = actions[section][action as keyof (typeof actions)[typeof section]]
        expect(() => (method as (...args: unknown[]) => void)(idArgs(section, action))).toThrow(
          `MatrixActions.${section}.${action}`,
        )
      }
    }
  })
})

/** Dummy id arguments satisfying each signature (ids, never names). */
function idArgs(section: keyof MatrixActions, action: string): unknown[] {
  if (section === 'cell') {
    return action === 'assignVariant'
      ? ['instruction-1', 'project-1', 'variant-1']
      : ['instruction-1', 'project-1']
  }
  if (section === 'row') return ['instruction-1']
  return action === 'move' ? ['project-1', 'left'] : ['project-1']
}

describe('the typed InjectionKey (the T-149 idiom)', () => {
  it('provides ONE object: the injected instance IS the harness-created one', () => {
    seen.length = 0
    const wrapper = mount(Harness, { slots: { default: () => h(InjectingProbe) } })
    mounted.push(wrapper)
    expect(seen).toHaveLength(1)
    const exposed = (wrapper.vm as unknown as { actions: MatrixActions }).actions
    expect(seen[0]).toBe(exposed)
  })

  it('throws outside the provider scope — no silent second owner', () => {
    expect(() => mount(OrphanProbe)).toThrow('outside the App-level matrix actions provider')
  })
})
