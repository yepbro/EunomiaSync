// The matrix UI-state owner's spec (T-153). The owner's contract is
// three facts: the defaults are the resting matrix (empty query, hidden
// concealed, nothing filtered/selected/collapsed), the SAME instance
// reaches every descendant (one owner — forking it is the bug the
// architecture review closed), and a call outside the provider scope is
// loud. The adoption (toolbar/rows writing these refs) is the matrix
// cards' T-170…T-188; nothing else may create the owner.
//
// The mount pattern is useDialogs.spec.ts's (T-149): a harness that
// creates and provides the owner and EXPOSES it, probes that inject.

import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h, provide } from 'vue'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { injectMatrixUi, matrixUiKey, useMatrixUi, type MatrixUi } from './ui'

const mounted: VueWrapper[] = []

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

const Harness = defineComponent({
  setup(_, { expose }) {
    const ui = useMatrixUi()
    provide(matrixUiKey, ui)
    expose({ ui })
    // A nested ref reads .value in a template (plain-object property).
    return { ui }
  },
  template: '<div class="harness">{{ ui.searchQuery.value }}<slot /></div>',
})

const seen: MatrixUi[] = []

const InjectingProbe = defineComponent({
  setup() {
    seen.push(injectMatrixUi())
    return () => h('span', 'probe')
  },
})

const OrphanProbe = defineComponent({
  setup() {
    injectMatrixUi()
    return () => h('span', 'orphan')
  },
})

describe('useMatrixUi (the owner factory)', () => {
  it('starts at the resting defaults — empty query, hidden concealed, nothing held', () => {
    const ui = useMatrixUi()
    expect(ui.searchQuery.value).toBe('')
    expect(ui.showHidden.value).toBe(false)
    expect(ui.hiddenProjectIds.value.size).toBe(0)
    expect(ui.selectedRowIds.value.size).toBe(0)
    expect(ui.collapsedSectionIds.value.size).toBe(0)
  })

  it('is live state: writes are visible through the refs', () => {
    const ui = useMatrixUi()
    ui.searchQuery.value = 'sync'
    ui.showHidden.value = true
    ui.selectedRowIds.value = new Set(['row-id-1'])
    expect(ui.searchQuery.value).toBe('sync')
    expect(ui.showHidden.value).toBe(true)
    expect(ui.selectedRowIds.value.has('row-id-1')).toBe(true)
  })
})

describe('the typed InjectionKey (the T-149 idiom)', () => {
  it('provides ONE owner: the injected instance IS the harness-created one', () => {
    seen.length = 0
    const wrapper = mount(Harness, { slots: { default: () => h(InjectingProbe) } })
    mounted.push(wrapper)
    expect(seen).toHaveLength(1)
    const exposed = (wrapper.vm as unknown as { ui: MatrixUi }).ui
    expect(seen[0]).toBe(exposed)
  })

  it('state flows down reactively: a write through the owner reaches the view', async () => {
    const wrapper = mount(Harness)
    mounted.push(wrapper)
    expect(wrapper.find('.harness').text()).toBe('')
    const { ui } = wrapper.vm as unknown as { ui: MatrixUi }
    ui.searchQuery.value = 'assign'
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.harness').text()).toBe('assign')
  })

  it('throws outside the provider scope — no silent second owner', () => {
    expect(() => mount(OrphanProbe)).toThrow('outside the App-level matrix UI provider')
  })
})
