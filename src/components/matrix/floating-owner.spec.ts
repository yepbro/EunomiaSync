// The floating-layer OWNER's pins (T-368, review H2; D-294). The
// one-open invariant regression suite (floating-layers.spec.ts) stays
// byte-identical and already passes through the owner — this file
// pins what the single owner ADDS on top of it:
//   - the invariant is global across kinds: opening the column menu
//     closes an open variant popover and vice versa (the demo's own
//     behavior, app.js 1291 — the old per-kind slots could not see it);
//   - the layer follows its trigger on scroll (the anchor recomputes
//     from the trigger's CURRENT rect) and closes when a scroll
//     carries the trigger out of the viewport (MAIN-032's "closed on
//     … scroll", refined per D-294 reading 2), while a scroll inside
//     the layer's own box keeps it (MAIN-032's acceptance: the long
//     text is scrollable);
//   - a resize re-clamps without closing (MAIN-032's "clamps to the
//     viewport"; the tooltip kind closes instead — MAIN-006's
//     literals, T-187's declared policies);
//   - a replaced layer's stale dismissal cannot kill its successor
//     (the close-trigger guard, D-294 reading 5);
//   - the close returns focus to the opening trigger (T-457, the
//     D-329 idiom): the popover's scroll box, the menu's item action
//     and Escape, the outside-click pair with the steal guard (a
//     focus already moved elsewhere is left), the tooltip kind
//     excluded;
//   - each fresh open remounts the renderer, so the menu's
//     focus-first-item demo fact (app.js ~1115) re-fires;
//   - through the frame's provider the ONE host renders the layer and
//     the cell renders nothing locally (the acceptance sentence:
//     cells and headers hold no layer state) — plus the structural
//     source pin against the state's return to the cells/headers.
//
// The position oracle is the demo's own arithmetic (app.js 1110–1112
// and 1280–1282, the viewport margin 8 included), transcribed here —
// an external vector, not a call of the implementation's
// placeFloating. Rects are stubbed on the trigger element (happy-dom
// does no layout); the expected style is computed from the same stub
// and the rendered box's offsetWidth/offsetHeight.
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { defineComponent, h, inject, nextTick, type Component } from 'vue'
// @ts-expect-error node builtins are not part of the src tsconfig
// project (it declares no node types; the project-palette.spec
// pattern). At runtime vitest runs in Node, so the import resolves.
import { readFileSync } from 'node:fs'
import MatrixCell from './MatrixCell.vue'
import ProjectColumnHeader from './ProjectColumnHeader.vue'
import MatrixFrame from '../shell/MatrixFrame.vue'
import { FloatingLayerKey, useFloatingLayer, type Anchor, type FloatingLayerApi } from './floating'
import { matrixUiKey, useMatrixUi } from '../../stores/matrix/ui'
import { createMatrixActions, matrixActionsKey } from '../../stores/matrix/actions'
import { i18n } from '../../i18n'
import type { AppConfig } from 'vue'
import type {
  Assignment,
  AssignmentMatrix,
  LibraryInstruction,
  LibraryRow,
} from '../../stores/library/types'
import type { Project } from '../../stores/projects/types'

// The grid inside the frame injects the matrix's UI-state owner
// (T-180/D-316) — the frame mounts carry a fresh owner in the mount
// options (VTU hands symbol keys to app.provide); the cell and the
// column header inject nothing of this owner and mount bare.
// The actions owner rides the options too (the App.vue posture): the
// grid's actions inject is deliberately nullable — a bare mount works
// but warns per rendered cell (the D-336 flood's source). No frame
// pin dispatches and the mounts carry no served ids; the owner is
// mostly LIVE (its sends run through the real stores; only the
// unwired shapes throw), which is why nothing here may reach it.
const mountFrame = (
  props: {
    projects: readonly Project[]
    rows: readonly LibraryRow[]
    assignments: AssignmentMatrix
  },
  stubs?: Record<string, Component | boolean>,
): VueWrapper =>
  track(
    mount(MatrixFrame, {
      global: {
        plugins: [i18n],
        stubs,
        provide: { [matrixUiKey]: useMatrixUi(), [matrixActionsKey]: createMatrixActions() },
      },
      props,
      attachTo: document.body,
    }),
  )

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
  variants: [
    { name: 'Strict', text: 'Run the strict formatter.' },
    { name: 'Loose', text: '' },
  ],
}

const rows: readonly LibraryRow[] = [instruction]

const assignment: Assignment = { state: 'main', dirty: false }

const assignmentsFor = (
  rows: readonly LibraryRow[],
  projects: readonly Project[],
): AssignmentMatrix => {
  const matrix: Record<string, Record<string, Assignment>> = {}
  for (const row of rows) {
    if (row.kind !== 'instruction') continue
    matrix[row.name] = {}
    for (const p of projects) matrix[row.name][p.name] = { ...assignment }
  }
  return matrix
}

// Each test's wrappers, unmounted in afterEach; the singleton owner is
// closed too, so no test leaks an open layer or live listeners into
// the next one.
const mounted: VueWrapper[] = []
const track = (wrapper: VueWrapper): VueWrapper => {
  mounted.push(wrapper)
  return wrapper
}

/**
 * The bare-mount warning filter (the D-336/T-443 reading): this spec's
 * SUBJECT is the module-singleton fallback the bare mounts exercise —
 * the cell and the header fall back to the shared singleton owner and
 * render their own host (MatrixCell.vue's documented bare-mount
 * posture), so providing the layers through the mount options would
 * mount the tests right out of their subject. The bare posture is
 * provider-FREE by design: along with the floating layer, the cell's
 * actions inject and the header's ui inject are the documented
 * nullable ones (no ids / no projectId are carried, so the
 * mount-time loudness guards never arm). The handler swallows exactly
 * those three warning classes and re-emits every other diagnostic
 * loudly (a targeted filter, never blanket silence — the D-336
 * declined-direction reading).
 */
const bareMountWarnHandler: AppConfig['warnHandler'] = (msg, _instance, trace) => {
  if (msg.includes('injection "Symbol(eunomia.matrix-floating-layer)" not found')) return
  if (msg.includes('injection "Symbol(eunomia.matrix-actions)" not found')) return
  if (msg.includes('injection "Symbol(eunomia.matrix-ui)" not found')) return
  console.warn(`[Vue warn]: ${msg}\n${trace}`)
}

const owner = useFloatingLayer()

const scroller = document.createElement('div')
document.body.append(scroller)

// The viewport facts some tests shadow (happy-dom has no real layout
// viewport; the instance properties shadow the accessor) — restored
// after each test so later tests read the real defaults.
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
  owner.close()
  scroller.scrollTop = 0
  setViewport(realViewport.width as number, realViewport.height as number)
})

const mountCell = (proj: Project): VueWrapper =>
  track(
    mount(MatrixCell, {
      props: { row: instruction, project: proj, assignment },
      global: { plugins: [i18n], config: { warnHandler: bareMountWarnHandler } },
      // Attached: clicks must bubble to the real document for the
      // dismiss and scroll paths (the floating-layers.spec pattern).
      attachTo: document.body,
    }),
  )

const mountHeader = (proj: Project): VueWrapper =>
  track(
    mount(ProjectColumnHeader, {
      props: { project: proj },
      global: { plugins: [i18n], config: { warnHandler: bareMountWarnHandler } },
      attachTo: document.body,
    }),
  )

/** The trigger rect the tests stub onto the eye/"⋮" element. */
const rect = (left: number, top: number): Anchor => ({
  left,
  right: left + 20,
  top,
  bottom: top + 20,
})

const stubTriggerRect = (trigger: Element, anchor: Anchor): void => {
  trigger.getBoundingClientRect = () =>
    ({
      ...anchor,
      x: anchor.left,
      y: anchor.top,
      width: anchor.right - anchor.left,
      height: anchor.bottom - anchor.top,
      toJSON: () => anchor,
    }) as DOMRect
}

/**
 * The demo's own positioning arithmetic (app.js 1110–1112 for the
 * menu's align 'end', 1280–1282 for the popover's align 'start'; the
 * viewport margin 8, the flip above the trigger's top) — the oracle
 * the style assertions compare against.
 */
const demoPlace = (
  anchor: Anchor,
  el: HTMLElement,
  align: 'start' | 'end',
  gap: number,
): { left: number; top: number } => {
  const w = el.offsetWidth
  const h = el.offsetHeight
  const x = Math.min(
    Math.max(8, align === 'end' ? anchor.right - w : anchor.left),
    Math.max(8, window.innerWidth - w - 8),
  )
  let y = anchor.bottom + gap
  if (y + h > window.innerHeight - 8) y = Math.max(8, anchor.top - h - gap)
  return { left: Math.round(x), top: Math.round(y) }
}

const expectBoxAt = (
  wrapper: VueWrapper,
  selector: string,
  anchor: Anchor,
  align: 'start' | 'end',
  gap: number,
): void => {
  const box = wrapper.find(selector).element as HTMLElement
  const expected = demoPlace(anchor, box, align, gap)
  expect(box.style.left).toBe(`${expected.left}px`)
  expect(box.style.top).toBe(`${expected.top}px`)
}

describe('the one-layer invariant is global across kinds (H2, D-294)', () => {
  it('opening the column menu closes the cell’s popover, and back', async () => {
    const cell = mountCell(project('proj-a', 'A'))
    const header = mountHeader(project('proj-b', 'B'))
    await cell.find('.cell-icon--eye').trigger('click')
    expect(cell.find('.variants-popover').exists()).toBe(true)
    await header.find('.col-menu-btn').trigger('click')
    expect(cell.find('.variants-popover').exists()).toBe(false)
    expect(cell.find('.cell-icon--eye').attributes('aria-expanded')).toBe('false')
    expect(header.find('.column-menu').exists()).toBe(true)
    // The replace is symmetric: the popover's return closes the menu.
    await cell.find('.cell-icon--eye').trigger('click')
    expect(header.find('.column-menu').exists()).toBe(false)
    expect(header.find('.col-menu-btn').attributes('aria-expanded')).toBe('false')
    expect(cell.find('.variants-popover').exists()).toBe(true)
  })

  it('a stale close from a replaced layer cannot close its successor', () => {
    const a = document.createElement('button')
    const b = document.createElement('button')
    document.body.append(a, b)
    try {
      owner.open({ kind: 'popover', entries: [] }, a)
      owner.open({ kind: 'menu' }, b)
      // The replaced layer's in-flight dismissal names ITS trigger —
      // the guard must ignore it (the same click that opened B).
      owner.close(a)
      expect(owner.state.value?.kind).toBe('menu')
      owner.close(b)
      expect(owner.state.value).toBeNull()
    } finally {
      a.remove()
      b.remove()
    }
  })

  it('Escape closes the open layer through the renderer’s useDismiss', async () => {
    const cell = mountCell(project('proj-a', 'A'))
    await cell.find('.cell-icon--eye').trigger('click')
    expect(cell.find('.variants-popover').exists()).toBe(true)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    expect(cell.find('.variants-popover').exists()).toBe(false)
    expect(cell.find('.cell-icon--eye').attributes('aria-expanded')).toBe('false')
  })
})

describe('the close returns focus to the opening trigger (T-457, the D-329 idiom)', () => {
  it('Escape from the popover’s focused scroll box returns focus to the eye', async () => {
    const cell = mountCell(project('proj-a', 'A'))
    await cell.find('.cell-icon--eye').trigger('click')
    const box = cell.find('.variants-popover')
    expect(box.exists()).toBe(true)
    // The keyboard path: the scroll box itself takes the focus (its
    // tabindex, T-405) — the Escape dismisses from THERE.
    ;(box.element as HTMLElement).focus()
    expect(document.activeElement).toBe(box.element)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    expect(cell.find('.variants-popover').exists()).toBe(false)
    expect(document.activeElement).toBe(cell.find('.cell-icon--eye').element)
  })

  it('Escape from the menu returns focus to the "⋮"', async () => {
    const header = mountHeader(project('proj-b', 'B'))
    await header.find('.col-menu-btn').trigger('click')
    const menu = header.find('.column-menu')
    expect(menu.exists()).toBe(true)
    ;(menu.find('button').element as HTMLElement).focus()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    expect(header.find('.column-menu').exists()).toBe(false)
    expect(document.activeElement).toBe(header.find('.col-menu-btn').element)
  })

  it('a menu item’s action returns focus to the "⋮" (the select closes the layer)', async () => {
    const header = mountHeader(project('proj-b', 'B'))
    await header.find('.col-menu-btn').trigger('click')
    const item = header.find('.column-menu button')
    ;(item.element as HTMLElement).focus()
    await item.trigger('click')
    await nextTick()
    expect(header.find('.column-menu').exists()).toBe(false)
    expect(document.activeElement).toBe(header.find('.col-menu-btn').element)
  })

  it('an outside click on a blank area returns focus to the trigger; a click onto another control is not stolen from', async () => {
    const cell = mountCell(project('proj-a', 'A'))
    const other = document.createElement('button')
    other.textContent = 'another control'
    document.body.append(other)
    try {
      await cell.find('.cell-icon--eye').trigger('click')
      expect(cell.find('.variants-popover').exists()).toBe(true)
      // The blank-area click: nothing takes focus, the trigger does.
      document.body.click()
      await nextTick()
      expect(cell.find('.variants-popover').exists()).toBe(false)
      expect(document.activeElement).toBe(cell.find('.cell-icon--eye').element)

      // Re-open and dismiss by clicking ONTO another control: its own
      // focus (mousedown precedes the dismissal) wins — the return
      // does not steal it back.
      await cell.find('.cell-icon--eye').trigger('click')
      expect(cell.find('.variants-popover').exists()).toBe(true)
      other.focus()
      other.click()
      await nextTick()
      expect(cell.find('.variants-popover').exists()).toBe(false)
      expect(document.activeElement).toBe(other)
    } finally {
      other.remove()
    }
  })

  it('the tooltip kind moves no focus on its closes (hover flows, D-393 reading 1)', () => {
    // The pre-close focus is BLURRED: the steal guard alone would
    // refuse a return into the body from any focused element, so this
    // pin's oracle must be the KIND exclusion alone — with the
    // exclusion line deleted the trigger would take focus and this
    // pin reddens (round-1 P2-1).
    ;(document.activeElement as HTMLElement | null)?.blur()
    expect(document.activeElement).toBe(document.body)
    const trigger = document.createElement('button')
    document.body.append(trigger)
    stubTriggerRect(trigger, rect(10, 10))
    try {
      owner.open({ kind: 'tooltip', text: 'hint' }, trigger)
      expect(owner.state.value?.kind).toBe('tooltip')
      owner.close()
      expect(owner.state.value).toBeNull()
      // The hover surface's dismissal leaves the document's focus
      // exactly where it was (body).
      expect(document.activeElement).toBe(document.body)
    } finally {
      trigger.remove()
    }
  })

  it('a hover-armed tooltip replacing a focused popover hands focus back to the popover’s opener (the replacement reading, T-457)', async () => {
    const cell = mountCell(project('proj-a', 'A'))
    const other = document.createElement('button')
    document.body.append(other)
    stubTriggerRect(other, rect(10, 10))
    try {
      await cell.find('.cell-icon--eye').trigger('click')
      const box = cell.find('.variants-popover')
      ;(box.element as HTMLElement).focus()
      expect(document.activeElement).toBe(box.element)
      // The hover-armed replacement (the row's 400 ms timer opens a
      // tooltip while the popover's box holds the keyboard focus): the
      // OUTGOING popover's return is deliberately kind-blind — its
      // keyboard user gets the opener back even when a hover flow
      // closed the surface (the reading recorded in the owner's
      // comment).
      owner.open({ kind: 'tooltip', text: 'hint' }, other)
      await nextTick()
      expect(owner.state.value?.kind).toBe('tooltip')
      expect(document.activeElement).toBe(cell.find('.cell-icon--eye').element)
    } finally {
      other.remove()
    }
  })
})

describe('each frame owns its layer (the round-1 review’s P2-1)', () => {
  it('two frames render ONE open layer; unmounting the layer’s frame tears its owner down', async () => {
    // The probe renders where a row would (inside the frame's provide
    // scope) and captures the injected owner, so the teardown is
    // pinned where it is observable: after the frame unmounts, its
    // owner's state must be null — a host-less ghost state with live
    // listeners would be invisible to any DOM query (the round-2
    // review's P2-2: the DOM-only half of this test cannot fail when
    // the scope teardown is deleted).
    let probeOwner: FloatingLayerApi | undefined
    const Probe = defineComponent({
      setup() {
        const injected = inject(FloatingLayerKey)
        probeOwner = injected ?? undefined
        return () => h('tr')
      },
    })
    const projectsA = [project('proj-a', 'A')]
    const projectsB = [project('proj-b', 'B')]
    const frameA = mountFrame(
      { projects: projectsA, rows, assignments: assignmentsFor(rows, projectsA) },
      { MatrixInstructionRow: Probe },
    )
    const frameB = mountFrame({
      projects: projectsB,
      rows,
      assignments: assignmentsFor(rows, projectsB),
    })
    expect(probeOwner).toBeDefined()
    await frameA.find('.col-menu-btn').trigger('click')
    // One layer in the whole document — A's instance owner, not the
    // shared singleton: B's host must render nothing.
    expect(document.querySelectorAll('.column-menu').length).toBe(1)
    expect(frameA.find('.column-menu').exists()).toBe(true)
    expect(frameB.find('.column-menu').exists()).toBe(false)
    expect(frameB.find('.col-menu-btn').attributes('aria-expanded')).toBe('false')
    // Unmounting the frame that HOLDS the open layer tears its owner
    // down: no ghost layer anywhere in the document — the host is
    // gone with the frame AND the owner state closed, so nothing can
    // re-render it.
    frameA.unmount()
    const i = mounted.indexOf(frameA)
    if (i >= 0) mounted.splice(i, 1)
    expect(document.querySelectorAll('.column-menu').length).toBe(0)
    // The teardown pin that can actually fail: the captured owner's
    // state is closed after its frame unmounted (the scope dispose),
    // and a scroll afterwards touches nothing.
    expect(probeOwner?.state.value).toBeNull()
    scroller.dispatchEvent(new Event('scroll'))
    expect(probeOwner?.state.value).toBeNull()
    // B's instance owner was never touched and still works.
    await frameB.find('.col-menu-btn').trigger('click')
    expect(document.querySelectorAll('.column-menu').length).toBe(1)
    expect(frameB.find('.col-menu-btn').attributes('aria-expanded')).toBe('true')
  })
})

describe('the layer follows its trigger on scroll (MAIN-032, D-294 reading 2)', () => {
  it('a scroll recomputes the anchor from the trigger’s CURRENT rect and keeps the layer open', async () => {
    const cell = mountCell(project('proj-a', 'A'))
    const eye = cell.find('.cell-icon--eye').element
    stubTriggerRect(eye, rect(300, 200))
    await cell.find('.cell-icon--eye').trigger('click')
    expect(cell.find('.variants-popover').exists()).toBe(true)
    expectBoxAt(cell, '.variants-popover', rect(300, 200), 'start', 6)
    // The matrix scrolls: the trigger's live rect moves, the box
    // follows instead of stranding at the open-time snapshot.
    const scrolled = rect(300, 400)
    stubTriggerRect(eye, scrolled)
    // The SAME instance must survive the recompute — the popover's
    // internal scroll position (MAIN-032's scrollable long text) is
    // the observable: a remount would reset it to 0.
    const box = cell.find('.variants-popover').element as HTMLElement
    box.scrollTop = 40
    scroller.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(cell.find('.variants-popover').exists()).toBe(true)
    expectBoxAt(cell, '.variants-popover', scrolled, 'start', 6)
    expect(cell.find('.cell-icon--eye').attributes('aria-expanded')).toBe('true')
    expect((cell.find('.variants-popover').element as HTMLElement).scrollTop).toBe(40)
  })

  it('a scroll that carries the trigger out of the viewport closes the layer', async () => {
    const cell = mountCell(project('proj-a', 'A'))
    const eye = cell.find('.cell-icon--eye').element
    stubTriggerRect(eye, rect(300, 200))
    await cell.find('.cell-icon--eye').trigger('click')
    expect(cell.find('.variants-popover').exists()).toBe(true)
    stubTriggerRect(eye, rect(300, window.innerHeight + 100))
    scroller.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(cell.find('.variants-popover').exists()).toBe(false)
    expect(cell.find('.cell-icon--eye').attributes('aria-expanded')).toBe('false')
  })

  it('a scroll inside the layer’s own box keeps the layer open (the long text is scrollable)', async () => {
    const cell = mountCell(project('proj-a', 'A'))
    const eye = cell.find('.cell-icon--eye').element
    stubTriggerRect(eye, rect(300, 200))
    await cell.find('.cell-icon--eye').trigger('click')
    const box = cell.find('.variants-popover').element
    box.dispatchEvent(new Event('scroll'))
    await nextTick()
    expect(cell.find('.variants-popover').exists()).toBe(true)
    expectBoxAt(cell, '.variants-popover', rect(300, 200), 'start', 6)
  })

  it('a window resize re-clamps the menu without closing it (the trigger stays visible)', async () => {
    // The viewport facts the clamp formula reads (happy-dom has no
    // real layout viewport; the instance properties shadow it). The
    // box's width is stubbed so the align-'end' clamp actually bites:
    // right-aligned under a "⋮" at the viewport's right edge, the
    // narrowed viewport pushes the clamped left back.
    setViewport(1024, 768)
    const header = mountHeader(project('proj-a', 'A'))
    const btn = header.find('.col-menu-btn').element
    stubTriggerRect(btn, rect(460, 200))
    await header.find('.col-menu-btn').trigger('click')
    const box = header.find('.column-menu').element
    Object.defineProperty(box, 'offsetWidth', { value: 300, configurable: true })
    // The width stub landed after the mount-time compute: one scroll
    // re-runs the position against it (the follow mechanism).
    scroller.dispatchEvent(new Event('scroll'))
    await nextTick()
    expectBoxAt(header, '.column-menu', rect(460, 200), 'end', 4)
    setViewport(480, 768)
    window.dispatchEvent(new Event('resize'))
    await nextTick()
    expect(header.find('.column-menu').exists()).toBe(true)
    expectBoxAt(header, '.column-menu', rect(460, 200), 'end', 4)
    expect(header.find('.col-menu-btn').attributes('aria-expanded')).toBe('true')
  })

  it('a popover survives a resize whose viewport still holds its trigger', async () => {
    setViewport(1024, 768)
    const cell = mountCell(project('proj-a', 'A'))
    const eye = cell.find('.cell-icon--eye').element
    stubTriggerRect(eye, rect(300, 200))
    await cell.find('.cell-icon--eye').trigger('click')
    expect(cell.find('.variants-popover').exists()).toBe(true)
    setViewport(500, 768)
    window.dispatchEvent(new Event('resize'))
    await nextTick()
    expect(cell.find('.variants-popover').exists()).toBe(true)
    expect(cell.find('.cell-icon--eye').attributes('aria-expanded')).toBe('true')
  })

  it('the tooltip kind closes on scroll and on resize — MAIN-006’s literals (T-187’s policies)', () => {
    const trigger = document.createElement('button')
    document.body.append(trigger)
    // A visible trigger: the close below must come from the POLICY,
    // not from the out-of-viewport rule (a zero rect would close
    // through the visibility path and pin nothing).
    stubTriggerRect(trigger, rect(10, 10))
    try {
      owner.open({ kind: 'tooltip', text: 'Run the formatter.' }, trigger)
      expect(owner.state.value?.kind).toBe('tooltip')
      scroller.dispatchEvent(new Event('scroll'))
      expect(owner.state.value).toBeNull()
      owner.open({ kind: 'tooltip', text: 'Run the formatter.' }, trigger)
      window.dispatchEvent(new Event('resize'))
      expect(owner.state.value).toBeNull()
    } finally {
      trigger.remove()
    }
  })
})

describe('a fresh open remounts the renderer (the menu’s focus fact)', () => {
  it('each open moves focus to the NEW menu’s first item (app.js ~1115)', async () => {
    // Through the frame's ONE host: the host patches (or remounts, if
    // keyed) in place — the bare-mount fallback would remount with
    // its own host switch and pin nothing.
    const projects = [project('proj-a', 'A'), project('proj-b', 'B')]
    const frame = mountFrame({ projects, rows, assignments: assignmentsFor(rows, projects) })
    const buttons = frame.findAll('.col-menu-btn')
    const firstButton = buttons[0]
    const secondButton = buttons[1]
    if (firstButton === undefined || secondButton === undefined)
      throw new Error('fixture drift: two columns expected')
    await firstButton.trigger('click')
    expect(document.activeElement).toBe(frame.find('.column-menu button').element)
    // A real click lands focus on the pressed "⋮" first (happy-dom's
    // dispatched click does not), so the fresh open must actively
    // pull focus into the NEW menu — a patched-in-place instance
    // would leave it on the "⋮".
    const secondButtonEl = secondButton.element as HTMLElement
    secondButtonEl.focus()
    expect(document.activeElement).toBe(secondButtonEl)
    await secondButton.trigger('click')
    expect(frame.findAll('.column-menu').length).toBe(1)
    expect(document.activeElement).toBe(frame.find('.column-menu button').element)
  })
})

describe('through the frame’s provider the ONE host renders (T-368 acceptance)', () => {
  it('the frame’s host renders the open layer; the cell renders nothing locally', async () => {
    const projects = [project('proj-a', 'A')]
    const frame = mountFrame({ projects, rows, assignments: assignmentsFor(rows, projects) })
    const eye = frame.find('.cell-icon--eye')
    expect(eye.exists()).toBe(true)
    await eye.trigger('click')
    await nextTick()
    expect(frame.find('.variants-popover').exists()).toBe(true)
    expect(eye.attributes('aria-expanded')).toBe('true')
    // NOT inside the cell — the frame's single host renders it.
    expect(frame.find('.c-cell .variants-popover').exists()).toBe(false)
    expect(frame.find('.matrix-wrap > .variants-popover').exists()).toBe(true)
    // Outside click still closes through the host-rendered layer.
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    expect(frame.find('.variants-popover').exists()).toBe(false)
  })
})

describe('cells and headers hold no layer state (the structural pin)', () => {
  // The acceptance sentence "cells and headers hold no layer state",
  // pinned structurally (the project-palette.spec source-scan
  // pattern): no anchor math, no dismissal wiring, no exclusive-slot
  // wiring, no direct layer-component imports in the consumers — the
  // open/close seam and the bare-mount fallback host must be there
  // instead. The derived popoverOpen/menuOpen computeds are the
  // aria-expanded facts (owner-state reads), not owned state.
  const readSource = (name: string): string => readFileSync(new URL(name, import.meta.url), 'utf8')

  const forCell = readSource('./MatrixCell.vue')
  const forHeader = readSource('./ProjectColumnHeader.vue')
  // The row joined the opener family with T-187 (the tooltip's
  // request arm — D-393 reading 1): the same posture, so the same
  // scan.
  const forRow = readSource('./MatrixInstructionRow.vue')

  const noLayerState =
    /popoverAnchor|menuAnchor|popoverTrigger|menuTrigger|anchorOf|placeFloating|useDismiss|useExclusiveLayer|from '\.\/VariantPopover\.vue'|from '\.\/ColumnMenu\.vue'/

  // The wider no-owned-ref half: the consumers may create no LAYER
  // state of their own — their ref-like calls are the trigger
  // useTemplateRef handles plus exactly three NAME-ANCHORED
  // non-layer latches, which the scan strips before testing (a
  // rename must edit this needle consciously; any OTHER
  // ref/shallowRef/reactive call still reddens): the CELL's toggle
  // latch `toggleInFlight` (T-173/D-314's write-in-flight gate),
  // the ROW's `tooltipPending` (T-187's request-in-flight flag over
  // the 400 ms timer — request state, never layer state) and — none
  // for the header, whose scan stays at zero unconditionally.
  // (Recorded blind spots, D-294: a renamed import (`ref as r`),
  // state wrapped in a locally defined composable, a plain mutable
  // variable driving a re-render through a prop, and reactive state
  // created in a descendant component all slip this needle; the
  // escape hatches are review and the behavioral pins above.)
  const noOwnedRefs = (source: string): boolean =>
    /\bref\(|\bshallowRef\(|\breactive\(/.test(
      source
        .replace('const toggleInFlight = ref(false)', 'const toggleInFlight = STRIPPED')
        .replace('const tooltipPending = ref(false)', 'const tooltipPending = STRIPPED'),
    )

  it('MatrixCell.vue: no layer state, the inject seam and the fallback host present', () => {
    expect(noLayerState.test(forCell)).toBe(false)
    expect(noOwnedRefs(forCell)).toBe(false)
    expect(forCell).toContain('FloatingLayerKey')
    expect(forCell).toContain('MatrixFloatingLayer')
    expect(forCell).toContain('inject(')
  })

  it('ProjectColumnHeader.vue: no layer state, the inject seam and the fallback host present', () => {
    expect(noLayerState.test(forHeader)).toBe(false)
    expect(noOwnedRefs(forHeader)).toBe(false)
    expect(forHeader).toContain('FloatingLayerKey')
    expect(forHeader).toContain('MatrixFloatingLayer')
    expect(forHeader).toContain('inject(')
  })

  it('MatrixInstructionRow.vue: no layer state, the inject seam and the fallback host present (T-187)', () => {
    expect(noLayerState.test(forRow)).toBe(false)
    expect(noOwnedRefs(forRow)).toBe(false)
    expect(forRow).toContain('FloatingLayerKey')
    expect(forRow).toContain('MatrixFloatingLayer')
    expect(forRow).toContain('inject(')
  })
})
