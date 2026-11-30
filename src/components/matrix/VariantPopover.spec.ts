// The variant popover's text battery (T-355, MAIN-032, over the REAL
// mock IPC): the card's acceptance oracles — a long variant text
// (the spec's own 2999-character number) renders IN FULL and the box
// that scrolls it is the landed viewport clamp (the css source pin;
// the real scrolling gesture stays manual-smoke §9 step 3), the
// "assigned" badge rides the assigned entry with the main variant
// first, Escape and an outside click close the box, and a custom cell
// carries no eye (that oracle lives in MatrixCell.spec, the cell's
// own battery). Beyond the AC: the texts ride variant_get BY ID at
// open (D-187/D-198 — library_get serves no content), the D-13
// marking follows the wire's is_empty (ALG-002's oracle, never a
// client-side re-derivation), a pending read claims nothing, a failed
// read marks its entry only with the muted note (the loud half stays
// on the console), the seed world (no ids) fetches nothing, the box
// re-clamps once the fetch settles (the settle tick), and a stale
// answer can never bury a fresher one (the token guard — the same
// row reopened for another cell after the variant changed). The
// T-405 pair: the scrolled box is keyboard-focusable — tabindex on
// the container (WCAG 2.1.1 / axe scrollable-region-focusable; the
// real tab-and-arrows gesture stays manual-smoke §9) — and the
// focused ring rides the grid's inset offset (the css source pin,
// D-356 reading 2).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
// @ts-expect-error node builtins are not part of the src tsconfig
// project (the MatrixGrid.spec/MatrixTreeRows.spec pattern); vitest
// runs in Node, so the import resolves at runtime.
import { readFileSync } from 'node:fs'
import { defineComponent, nextTick, ref } from 'vue'
import VariantPopover from './VariantPopover.vue'
import { i18n } from '../../i18n'
import { ipc } from '../../ipc'
import { mockState, resetMockState, type MockLibraryRow } from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'
import type { VariantEntry } from './floating'

// A small pinned world: two variants per instruction (the main plus
// one alternative), no assignments — every test stages its own
// contents (the §5.7 posture).
const POPOVER_PROFILE: FixtureProfile = {
  seed: 35,
  projects: 2,
  instructions: 2,
  headings: 1,
  assignments: 0,
  archivedProjects: 0,
  variantsPerInstruction: 2,
  exclusions: 0,
}

/** The staged world's facts: the first instruction row's ids. */
function popoverWorld(): { mainId: string; altId: string; altName: string } {
  const state = mockState()
  const instruction = state.library.find(
    (item): item is MockLibraryRow & { kind: 'instruction' } => item.kind === 'instruction',
  )
  if (!instruction) throw new Error('world has no instruction row')
  const main = instruction.variants.find((variant) => variant.isMain && variant.state === 'active')
  if (!main) throw new Error('world instruction has no active main')
  const alt = instruction.variants.find((variant) => !variant.isMain && variant.state === 'active')
  if (!alt) throw new Error('world instruction has no active alternative')
  return { mainId: main.id, altId: alt.id, altName: alt.name }
}

/** Stage a variant's stored content (the commands.spec seedLibrary
 *  posture: the in-memory mock state mutates directly, then the REAL
 *  commands run over it). */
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

/** An entry builder: id-bearing entries carry '' as the snapshot
 *  placeholder (the served world's shape — no wire content), id-less
 *  ones carry the seed snapshot verbatim. */
const entry = (parts: {
  name: string
  current: boolean
  variantId?: string
  text?: string
  isEmpty?: boolean
}): VariantEntry => ({
  name: parts.name,
  text: parts.text ?? '',
  isEmpty: parts.isEmpty ?? false,
  current: parts.current,
  ...(parts.variantId !== undefined ? { variantId: parts.variantId } : {}),
})

/**
 * The close-wiring harness: the popover's close emit hides it (the
 * bare cell's own MatrixFloatingLayer forwards the emit the same way;
 * a bare popover mount has no parent to react otherwise).
 */
const Harness = defineComponent({
  components: { VariantPopover },
  props: {
    entries: { type: Array, required: true },
    anchor: { type: Object, required: true },
  },
  setup() {
    const visible = ref(true)
    return { visible }
  },
  template:
    '<span><VariantPopover v-if="visible" :entries="entries" :anchor="anchor" ' +
    ':trigger="null" @close="visible = false" /></span>',
})

const ANCHOR = { left: 100, right: 140, top: 90, bottom: 100 }

// Each test's wrappers, unmounted in afterEach — a failed assertion
// must not leak live dismiss listeners into the next test (the
// floating-layers.spec discipline).
const mounted: VueWrapper[] = []
const track = (wrapper: VueWrapper): VueWrapper => {
  mounted.push(wrapper)
  return wrapper
}

const mountPopover = (entries: readonly VariantEntry[]): VueWrapper =>
  track(
    mount(Harness, {
      // A mutable copy: the harness prop's runtime Array type cannot
      // carry a readonly array (TS4104), and the popover's snapshot
      // posture never mutates it.
      props: { entries: [...entries], anchor: ANCHOR },
      global: { plugins: [i18n] },
      attachTo: document.body,
    }),
  )

/** The house settle-drain (the gated-fetch idiom): flush until the
 *  popover's fetch fact holds, loud on a stall. */
async function settleUntil(predicate: () => boolean): Promise<void> {
  for (let i = 0; i < 50; i += 1) {
    if (predicate()) return
    await flushPromises()
  }
  throw new Error('the popover fetch did not settle within the drain bound')
}

const textOf = (wrapper: VueWrapper, name: string): string | null => {
  const item = wrapper.findAll('.vp-item').find((node) => node.find('.vp-name').text() === name)
  return item === undefined
    ? null
    : item.find('.vp-text').exists()
      ? item.find('.vp-text').text()
      : null
}

describe('the popover fetches its texts at open (T-355, over the REAL mock)', () => {
  beforeEach(() => {
    resetMockState(POPOVER_PROFILE)
  })

  afterEach(() => {
    for (const wrapper of mounted.splice(0)) wrapper.unmount()
    vi.restoreAllMocks()
  })

  it('the reads ride variant_get BY ID — one per entry, and the answers render', async () => {
    const world = popoverWorld()
    stageContent(world.altId, 'The alternative body.')
    const real = ipc.commands.variantGet.bind(ipc.commands)
    const spy = vi
      .spyOn(ipc.commands, 'variantGet')
      .mockImplementation((id, options) => real(id, options))
    const wrapper = mountPopover([
      entry({ name: 'Main (main variant)', current: false, variantId: world.mainId }),
      entry({ name: world.altName, current: true, variantId: world.altId }),
    ])
    await settleUntil(() => spy.mock.calls.length >= 2)
    await flushPromises()
    // The wire oracle: one variant_get per id, the payload's ids.
    expect(spy).toHaveBeenCalledTimes(2)
    expect(spy).toHaveBeenCalledWith(world.mainId)
    expect(spy).toHaveBeenCalledWith(world.altId)
    // The answers render verbatim (the D-198 content).
    expect(textOf(wrapper, 'Main (main variant)')).toBe((await real(world.mainId)).content)
    expect(textOf(wrapper, world.altName)).toBe('The alternative body.')
    // The assigned badge rides the assigned entry only.
    const items = wrapper.findAll('.vp-item')
    expect(items[0]?.find('.vp-current').exists()).toBe(false)
    expect(items[1]?.find('.vp-current').text()).toBe('assigned')
    // Main first (MAIN-032).
    expect(items[0]?.find('.vp-name').text()).toBe('Main (main variant)')
  })

  it('the 2999-character text renders IN FULL — no truncation (the AC)', async () => {
    const world = popoverWorld()
    const long = 'x'.repeat(2999)
    stageContent(world.altId, long)
    const wrapper = mountPopover([
      entry({ name: world.altName, current: true, variantId: world.altId }),
    ])
    await settleUntil(() => textOf(wrapper, world.altName) !== null)
    // In full: every character, the exact string — the demo's
    // 600-character clamp is the regression this pin forbids.
    expect(textOf(wrapper, world.altName)).toBe(long)
    expect(textOf(wrapper, world.altName)).toHaveLength(2999)
  })

  it('the box that scrolls the long text is the landed viewport clamp (the css source pin)', () => {
    // The readSource indirection is load-bearing (the MatrixGrid.spec
    // pattern): vite rewrites a literal-URL new URL() into an asset
    // reference, so the relative path rides a variable.
    const cssRelative = './matrix-popover.css'
    const css = readFileSync(new URL(cssRelative, import.meta.url), 'utf8')
    expect(css).toMatch(/\.variants-popover \{[^}]*max-block-size: min\(72vh, 560px\);/)
    expect(css).toMatch(/\.variants-popover \{[^}]*overflow-y: auto;/)
    // And the stylesheet must stay IMPORTED for the clamp to reach the
    // app at all (the MatrixGrid round-1 P3-6b lesson).
    const mainCssRelative = '../../assets/main.css'
    const mainCss = readFileSync(new URL(mainCssRelative, import.meta.url), 'utf8')
    expect(mainCss).toMatch(/@import '\.\.\/components\/matrix\/matrix-popover\.css';/)
  })

  it('the scrolled box is keyboard-focusable — tabindex on the container (T-405, WCAG 2.1.1)', () => {
    const wrapper = mountPopover([
      entry({ name: 'Main (main variant)', current: false, text: 'seed', isEmpty: false }),
    ])
    // The viewport clamp makes .variants-popover a scroll region; the
    // axe scrollable-region-focusable fix is tabindex ON the
    // container — focused (tab), the arrows scroll the long text
    // natively (the gesture itself stays manual-smoke §9 step 4).
    expect(wrapper.find('.variants-popover').attributes('tabindex')).toBe('0')
  })

  it('the focused box keeps the house focus ring — the grid inset offset (the css source pin, T-405)', () => {
    // The ring definition is the global UI-021 :focus-visible rule
    // (theme.spec pins it); the component adds only the grid's inset
    // offset (matrix-frame.css's .matrix-grid:focus-visible idiom —
    // no new pattern, D-356 reading 2). The readFileSync idiom of the
    // clamp pin above; the block body is EQUALITY-pinned so any extra
    // declaration smuggled into the rule (a hand-rolled outline
    // width/color, a shadow ring) reds the pin (round-1 P3-2).
    const cssRelative = './matrix-popover.css'
    const css = readFileSync(new URL(cssRelative, import.meta.url), 'utf8')
    const block = css.match(/\.variants-popover:focus-visible \{([^}]*)\}/)
    expect(block?.[1].trim()).toBe('outline-offset: -2px;')
  })

  it('a pending read claims nothing; the D-13 marking rides the wire is_empty', async () => {
    const world = popoverWorld()
    stageContent(world.altId, '   \n\t  ')
    const wrapper = mountPopover([
      entry({ name: 'Main (main variant)', current: false, variantId: world.mainId }),
      entry({ name: world.altName, current: true, variantId: world.altId }),
    ])
    // BEFORE the wire has spoken: neither the text nor the empty note
    // renders — a pending read claims nothing (the D-310 loaded-fact
    // posture; a premature empty note would claim "outputs no text").
    expect(wrapper.find('.vp-text').exists()).toBe(false)
    expect(wrapper.find('.vp-empty').exists()).toBe(false)
    await settleUntil(() => wrapper.find('.vp-empty').exists())
    // The whitespace-only body answers is_empty: true (ALG-002's
    // oracle through the mock's own outputsNoText) — the D-13 note.
    const emptyItem = wrapper
      .findAll('.vp-item')
      .find((node) => node.find('.vp-name').text() === world.altName)
    expect(emptyItem?.find('.vp-empty').text()).toBe('Empty variant — outputs no text (D-13)')
    expect(emptyItem?.find('.vp-text').exists()).toBe(false)
    // The non-empty sibling renders its text.
    expect(textOf(wrapper, 'Main (main variant)')).not.toBeNull()
  })

  it('a failed read marks its entry with the muted note — the sibling keeps reading, the console stays loud', async () => {
    const world = popoverWorld()
    stageContent(world.altId, 'The healthy body.')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const wrapper = mountPopover([
      // A stale id: the REAL mock's E_VALIDATION refusal (D-198's
      // unknown-id shape), not a stub.
      entry({ name: 'Gone variant', current: false, variantId: 'no-such-variant-id' }),
      entry({ name: world.altName, current: true, variantId: world.altId }),
    ])
    await settleUntil(() => wrapper.find('.vp-empty').exists())
    const failedItem = wrapper
      .findAll('.vp-item')
      .find((node) => node.find('.vp-name').text() === 'Gone variant')
    expect(failedItem?.find('.vp-empty').text()).toBe(
      'The text is not available — the variant may have been removed.',
    )
    // The healthy sibling is untouched.
    expect(textOf(wrapper, world.altName)).toBe('The healthy body.')
    // The loud half: the diagnostic reached the console.
    expect(consoleError).toHaveBeenCalled()
  })

  it('the seed world (no ids) fetches nothing and renders its snapshot facts', async () => {
    const real = ipc.commands.variantGet.bind(ipc.commands)
    const spy = vi
      .spyOn(ipc.commands, 'variantGet')
      .mockImplementation((id, options) => real(id, options))
    const wrapper = mountPopover([
      entry({
        name: 'Main (main variant)',
        current: true,
        text: 'The seed main text.',
        isEmpty: false,
      }),
      entry({ name: 'Seedless', current: false, text: '', isEmpty: true }),
    ])
    await flushPromises()
    expect(spy).not.toHaveBeenCalled()
    expect(textOf(wrapper, 'Main (main variant)')).toBe('The seed main text.')
    const emptyItem = wrapper
      .findAll('.vp-item')
      .find((node) => node.find('.vp-name').text() === 'Seedless')
    expect(emptyItem?.find('.vp-empty').text()).toBe('Empty variant — outputs no text (D-13)')
  })

  it('Escape closes the box (MAIN-032, the composed dismissal)', async () => {
    const wrapper = mountPopover([
      entry({ name: 'Main (main variant)', current: false, text: 'seed', isEmpty: false }),
    ])
    expect(wrapper.find('.variants-popover').exists()).toBe(true)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    expect(wrapper.find('.variants-popover').exists()).toBe(false)
  })

  it('an outside click closes the box (MAIN-032, the composed dismissal)', async () => {
    const wrapper = mountPopover([
      entry({ name: 'Main (main variant)', current: false, text: 'seed', isEmpty: false }),
    ])
    expect(wrapper.find('.variants-popover').exists()).toBe(true)
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flushPromises()
    expect(wrapper.find('.variants-popover').exists()).toBe(false)
  })

  it('the box re-clamps when the fetch settles (the settle tick)', async () => {
    const world = popoverWorld()
    stageContent(world.altId, 'body')
    // The fetch is GATED so the test controls the settle moment: the
    // mount-time position flushes first (the box's own ref settling),
    // then the box size changes, and the settle tick is the ONLY
    // remaining dependency that can move the box.
    let release: (answer: Awaited<ReturnType<typeof ipc.commands.variantGet>>) => void = () => {}
    const gate = new Promise<Awaited<ReturnType<typeof ipc.commands.variantGet>>>((resolve) => {
      release = resolve
    })
    const real = ipc.commands.variantGet.bind(ipc.commands)
    vi.spyOn(ipc.commands, 'variantGet').mockImplementation(() => gate)
    const realHeight = window.innerHeight
    Object.defineProperty(window, 'innerHeight', { value: 600, configurable: true })
    try {
      const wrapper = mountPopover([
        entry({ name: world.altName, current: true, variantId: world.altId }),
      ])
      // The box at mount: small (pending names). The trigger sits near
      // the viewport's bottom half; the unclamped position hangs below.
      const boxEl = wrapper.find('.variants-popover').element as HTMLElement
      await nextTick()
      const below = boxEl.style.top
      // The box grows to hold the fetched texts (the stub the test
      // controls): the same trigger can no longer anchor it below.
      Object.defineProperty(boxEl, 'offsetHeight', { value: 1000, configurable: true })
      release(await real(world.altId))
      await flushPromises()
      // The settle tick re-evaluated the position: the box flipped
      // above (clamped to the margin — placeFloating's formula with a
      // box taller than the free space), not left at the mount-time
      // spot where the grown box would overflow the viewport.
      expect(boxEl.style.top).not.toBe(below)
      expect(boxEl.style.top).toBe('8px')
    } finally {
      Object.defineProperty(window, 'innerHeight', { value: realHeight, configurable: true })
    }
  })

  it('a stale answer never buries a fresher one — the same row reopened for another cell after an edit', async () => {
    const world = popoverWorld()
    stageContent(world.altId, 'The original body.')
    // The stale cycle: the first open's read is gated — its answer is
    // the REAL pre-edit one, held back until after the fresh open.
    let release: (answer: Awaited<ReturnType<typeof ipc.commands.variantGet>>) => void = () => {}
    const gate = new Promise<Awaited<ReturnType<typeof ipc.commands.variantGet>>>((resolve) => {
      release = resolve
    })
    const real = ipc.commands.variantGet.bind(ipc.commands)
    let gated = true
    vi.spyOn(ipc.commands, 'variantGet').mockImplementation((id, options) =>
      gated ? gate : real(id, options),
    )
    const staleEntry = [entry({ name: world.altName, current: true, variantId: world.altId })]
    const a = mountPopover(staleEntry)
    const staleAnswer = await real(world.altId)
    // The variant changes under the open popover (variant_update's
    // world): the body the fresh open must show.
    stageContent(world.altId, 'The updated body.')
    // Cell B of the SAME row (the same variant ids) reopens the
    // popover — A's layer closes, B's fetch rides the real wire.
    mounted.splice(mounted.indexOf(a), 1)
    a.unmount()
    gated = false
    const b = mountPopover(staleEntry)
    await settleUntil(() => textOf(b, world.altName) === 'The updated body.')
    // NOW the stale answer lands (a fresh answer already settled —
    // the exact ordering the guard exists for).
    release(staleAnswer)
    await flushPromises()
    // B's box keeps the fresh answer; the stale one appears nowhere.
    expect(textOf(b, world.altName)).toBe('The updated body.')
    expect(b.find('.variants-popover').exists()).toBe(true)
  })
})
