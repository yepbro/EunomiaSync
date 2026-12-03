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
import { createMatrixWarnFilter } from '../../components/matrix/warn-filter'
import {
  injectMatrixUi,
  matrixUiKey,
  projectToken,
  reconcileSelectedTokens,
  useMatrixUi,
  type MatrixUi,
} from './ui'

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
    // The mount's warnings are the tested posture's by-products (the
    // D-336/T-443 targeted-filter reading): the inject not-found on
    // the deliberately missing provider, and the missing-template
    // notice the thrown setup leaves behind. The filter swallows
    // exactly those two and re-emits every other diagnostic loudly
    // (the shared mechanic, D-432).
    const orphanMountWarnings = createMatrixWarnFilter([
      'injection "Symbol(eunomia.matrix-ui)" not found',
      'Component is missing template or render function',
    ])
    expect(() =>
      mount(OrphanProbe, { global: { config: { warnHandler: orphanMountWarnings } } }),
    ).toThrow('outside the App-level matrix UI provider')
  })
})

describe('reconcileSelectedTokens — the selection-set hygiene (T-183, D-347 reading 9)', () => {
  /** The seed world's rows: no ids — the tokens are the names. */
  const rows = (): { kind: string; name: string }[] => [
    { kind: 'heading', name: 'General' },
    { kind: 'instruction', name: 'Language of responses' },
    { kind: 'instruction', name: 'Response tone' },
  ]

  it('a token no served instruction row carries is dropped — headings are not rows', () => {
    // 'General' IS a served row's name, but a HEADING: headings carry
    // no cells (MAIN-001) and are never selectable — its token is as
    // stale as a ghost's.
    const next = reconcileSelectedTokens(
      rows(),
      new Set(['Language of responses', 'General', 'ghost']),
    )
    expect(next).toEqual(new Set(['Language of responses']))
  })

  it('answers null when nothing needs dropping — the caller writes only on a real change', () => {
    expect(reconcileSelectedTokens(rows(), new Set(['Response tone']))).toBeNull()
  })

  it('answers null on an empty selection — the no-op short-circuit', () => {
    expect(reconcileSelectedTokens(rows(), new Set())).toBeNull()
  })

  it('every token stale — the honest empty set', () => {
    const next = reconcileSelectedTokens(rows(), new Set(['gone-a', 'gone-b']))
    expect(next).toEqual(new Set())
  })
})

describe('reconcileSelectedTokens over the served tokens (T-453/D-428 — the id vocabulary)', () => {
  /** The live world's rows: the mapped served shapes (ids on). */
  const servedRows = (): {
    kind: string
    name: string
    id?: string
  }[] => [
    { kind: 'heading', id: 'h-root', name: 'General' },
    { kind: 'instruction', id: 'i-lang', name: 'Language of responses' },
    { kind: 'instruction', id: 'i-tone', name: 'Response tone' },
  ]

  it('the served ids survive; the display names are not tokens — a name in the set drops', () => {
    // The vocabulary pin (the mutation oracle): the selection holds
    // one id and one seed-era name; the name matches no served token
    // (the ids) and drops, the heading id is not an instruction row
    // and would drop too.
    const next = reconcileSelectedTokens(
      servedRows(),
      new Set(['i-lang', 'Language of responses', 'h-root']),
    )
    expect(next).toEqual(new Set(['i-lang']))
  })

  it('answers null when every id is served — the no-op short-circuit on ids', () => {
    expect(reconcileSelectedTokens(servedRows(), new Set(['i-lang', 'i-tone']))).toBeNull()
  })

  it('every id stale — the honest empty set (the deleted-instruction fold)', () => {
    const next = reconcileSelectedTokens(servedRows(), new Set(['i-gone', 'i-also-gone']))
    expect(next).toEqual(new Set())
  })
})

describe('projectToken — the filter-set identity (T-511, the column twin of the law)', () => {
  it('the served column derives its DB-002 id — never the display name', () => {
    // The live world: the store's ProjectColumn always carries the id.
    const token = projectToken({ name: 'parser-core 0', id: '01a1f640-bc00' })
    expect(token).toBe('01a1f640-bc00')
  })

  it('the seed demo project derives its name — the id-less world stays name-keyed', () => {
    // The seed world: `Project` carries no id, so the name IS the
    // token — the demo's filter behavior unchanged (the D-403 law's
    // each-world-consistent posture).
    expect(projectToken({ name: 'quotameter' })).toBe('quotameter')
  })
})
