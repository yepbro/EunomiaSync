// The instruction text tooltip's own battery (T-187, MAIN-006/009,
// over the REAL mock IPC wherever a read runs): the box's halves of
// the spec literals — the 600-character ellipsis clamp (the exact
// boundary: 600 renders whole, 601 truncates to the first 600 + '…',
// the AC's truncation oracle), the mounted layer's variant_get read
// (T-355's posture: the fetch at mount IS at open, the ANSWER's
// content renders — never the snapshot text), the D-13 is_empty
// verdict rendering no box (MAIN-009's "gets no text tooltip" held
// at the layer), a pending read claiming nothing (the D-310 loaded-
// fact posture), a refused read leaving no box (the quiet posture —
// the loud half is the console's, the id only, house rule 8), the
// seed snapshot rendering untouched with no IPC, and the position:
// the demo's own clamp arithmetic (app.js 540–548, transcribed into
// the assertions — never a call of the implementation's placeFloating,
// the D-294 oracle discipline) rendered as the inline style, absent
// without an anchor.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import InstructionTextTooltip from './InstructionTextTooltip.vue'
import { ipc } from '../../ipc'
import { mockState, resetMockState, type MockLibraryRow } from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'
import type { Anchor } from './floating'

// A small pinned world: two variants per instruction (the main plus
// one alternative), no assignments — every test stages its own
// contents (the §5.7 posture, the VariantPopover.spec shape).
const TOOLTIP_PROFILE: FixtureProfile = {
  seed: 35,
  projects: 2,
  instructions: 2,
  headings: 1,
  assignments: 0,
  archivedProjects: 0,
  variantsPerInstruction: 2,
  exclusions: 0,
}

/** The staged world's fact: the first instruction row's main id. */
function mainVariantId(): string {
  const state = mockState()
  const instruction = state.library.find(
    (item): item is MockLibraryRow & { kind: 'instruction' } => item.kind === 'instruction',
  )
  if (!instruction) throw new Error('world has no instruction row')
  const main = instruction.variants.find((variant) => variant.isMain && variant.state === 'active')
  if (!main) throw new Error('world instruction has no active main')
  return main.id
}

/** Stage a variant's stored content (the in-memory mock state
 *  mutates directly, then the REAL commands run over it). */
function stageContent(id: string, content: string): void {
  const state = mockState()
  for (const item of state.library) {
    if (item.kind !== 'instruction') continue
    const variant = item.variants.find((candidate) => candidate.id === id)
    if (variant !== undefined) {
      variant.content = content
      return
    }
  }
  throw new Error(`staging missed the variant ${id}`)
}

const mounted: VueWrapper[] = []

const mountTooltip = (props: {
  text: string
  open?: boolean
  variantId?: string
  anchor?: Anchor
}): VueWrapper => {
  const wrapper = mount(InstructionTextTooltip, {
    props: { open: true, ...props },
  })
  mounted.push(wrapper)
  return wrapper
}

/** The happy-dom viewport is deterministic while a position test
 *  runs (the floating-owner idiom) — the arithmetic below transcribes
 *  the demo against these numbers. */
const realViewport = {
  width: Object.getOwnPropertyDescriptor(window, 'innerWidth')?.value ?? window.innerWidth,
  height: Object.getOwnPropertyDescriptor(window, 'innerHeight')?.value ?? window.innerHeight,
}
const setViewport = (width: number, height: number): void => {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true })
  Object.defineProperty(window, 'innerHeight', { value: height, configurable: true })
}

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  setViewport(realViewport.width as number, realViewport.height as number)
  // A spy on the facade restores (vitest's per-test hygiene — the
  // D-272 trap rule).
  vi.restoreAllMocks()
})

beforeEach(() => {
  resetMockState(TOOLTIP_PROFILE)
})

describe('InstructionTextTooltip: the snapshot arm (the seed world, T-364 posture)', () => {
  it('open renders the snapshot text verbatim; closed renders nothing', () => {
    const open = mountTooltip({ text: 'Always answer in the user\u2019s language.' })
    const box = open.get('.text-tooltip')
    expect(box.attributes('role')).toBe('tooltip')
    expect(box.text()).toBe('Always answer in the user\u2019s language.')
    const closed = mountTooltip({ text: 'Something.', open: false })
    expect(closed.find('.text-tooltip').exists()).toBe(false)
  })

  it('the seed snapshot fetches nothing — no IPC on the id-less box', async () => {
    const spy = vi.spyOn(ipc.commands, 'variantGet')
    mountTooltip({ text: 'Just the stored fact.' })
    await flushPromises()
    expect(spy).not.toHaveBeenCalled()
  })

  it('an empty snapshot text is no text — the demo\u2019s falsy guard (app.js 554), no box', () => {
    // The seed types mark the empty instruction with `null` (never
    // ''), but the component is reused: the showcase passes
    // `row.text ?? ''`, so an id-less empty string must render no box
    // — the demo guards falsy, not null-only (app.js 553–554).
    const wrapper = mountTooltip({ text: '', open: true })
    expect(wrapper.find('.text-tooltip').exists()).toBe(false)
  })
})

describe('InstructionTextTooltip: the 600-character clamp (MAIN-006, the AC oracle)', () => {
  it('600 characters render whole — no ellipsis at the boundary', () => {
    const text = 'a'.repeat(600)
    const wrapper = mountTooltip({ text })
    expect(wrapper.get('.text-tooltip').text()).toBe(text)
    expect(wrapper.get('.text-tooltip').text()).not.toContain('\u2026')
  })

  it('601 characters truncate to the first 600 with an ellipsis', () => {
    const text = `b`.repeat(600) + 'c'
    const wrapper = mountTooltip({ text })
    const rendered = wrapper.get('.text-tooltip').text()
    expect(rendered).toBe(`${'b'.repeat(600)}\u2026`)
    expect(rendered).toHaveLength(601)
    expect(rendered).not.toContain('c')
  })
})

describe('InstructionTextTooltip: the mounted layer reads variant_get by id (T-355 posture)', () => {
  it('the answer\u2019s content renders — the snapshot text never does', async () => {
    const id = mainVariantId()
    stageContent(id, 'The fetched main body.')
    const real = ipc.commands.variantGet.bind(ipc.commands)
    const wire = vi
      .spyOn(ipc.commands, 'variantGet')
      .mockImplementation((called, options) => real(called, options))
    const wrapper = mountTooltip({ text: 'SNAPSHOT-MUST-NOT-RENDER', variantId: id })
    await flushPromises()
    expect(wire).toHaveBeenCalledTimes(1)
    expect(wire).toHaveBeenCalledWith(id)
    expect(wrapper.get('.text-tooltip').text()).toBe('The fetched main body.')
    expect(wrapper.get('.text-tooltip').text()).not.toContain('SNAPSHOT')
  })

  it('an empty main (is_empty, the D-13 oracle) renders no box — MAIN-009\u2019s no-text-tooltip', async () => {
    const id = mainVariantId()
    stageContent(id, '')
    const real = ipc.commands.variantGet.bind(ipc.commands)
    vi.spyOn(ipc.commands, 'variantGet').mockImplementation((called, options) =>
      real(called, options),
    )
    const wrapper = mountTooltip({ text: 'SNAPSHOT-MUST-NOT-RENDER', variantId: id })
    await flushPromises()
    expect(wrapper.find('.text-tooltip').exists()).toBe(false)
  })

  it('a pending read claims nothing — no box before the answer lands', async () => {
    const id = mainVariantId()
    vi.spyOn(ipc.commands, 'variantGet').mockReturnValue(new Promise(() => {}))
    const wrapper = mountTooltip({ text: 'SNAPSHOT-MUST-NOT-RENDER', variantId: id })
    await flushPromises()
    expect(wrapper.find('.text-tooltip').exists()).toBe(false)
  })

  it('a refused read leaves no box and reports the id only — the quiet posture (rule 8)', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const wrapper = mountTooltip({ text: 'SNAPSHOT-MUST-NOT-RENDER', variantId: 'no-such-variant' })
    await flushPromises()
    expect(wrapper.find('.text-tooltip').exists()).toBe(false)
    // The diagnostic's shape: exactly one line, the fixed catalog
    // prefix naming THIS variant's id — the stored text has no path
    // into it (the message is built from the id, house rule 8).
    expect(errorSpy).toHaveBeenCalledTimes(1)
    const message = String(errorSpy.mock.calls[0]?.[0])
    expect(message.startsWith("variant_get failed for the name tooltip's variant")).toBe(true)
    expect(message.endsWith('no-such-variant')).toBe(true)
  })
})

describe('InstructionTextTooltip: the position (the demo\u2019s clamp arithmetic, app.js 540\u2013548)', () => {
  it('places below the anchor\u2019s left edge, inside the viewport margins', async () => {
    setViewport(1280, 768)
    // happy-dom has no layout: the box measures 0×0, so the demo's
    // arithmetic (x = min(max(8, r.left), max(8, vw − w − 8));
    // y = r.bottom + 6, flipped above the top when it would overflow
    // the bottom) is asserted against these transcribed values.
    const wrapper = mountTooltip({
      text: 'Positioned.',
      anchor: { left: 100, right: 200, top: 50, bottom: 70 },
    })
    // The position computed reads the box's template ref — the style
    // lands on the tick after the ref binds.
    await nextTick()
    expect(wrapper.get('.text-tooltip').attributes('style')).toContain('left: 100px')
    expect(wrapper.get('.text-tooltip').attributes('style')).toContain('top: 76px')
  })

  it('flips above the anchor when below would overflow the bottom', async () => {
    setViewport(1280, 768)
    // y = 764 + 6 = 770 > 768 − 8 → y = max(8, 750 − 0 − 6) = 744.
    const wrapper = mountTooltip({
      text: 'Flipped.',
      anchor: { left: 100, right: 200, top: 750, bottom: 764 },
    })
    await nextTick()
    expect(wrapper.get('.text-tooltip').attributes('style')).toContain('top: 744px')
  })

  it('no anchor — no inline position (the bare showcase\u2019s natural flow)', async () => {
    const wrapper = mountTooltip({ text: 'In flow.' })
    await nextTick()
    expect(wrapper.get('.text-tooltip').attributes('style')).toBeUndefined()
  })
})
