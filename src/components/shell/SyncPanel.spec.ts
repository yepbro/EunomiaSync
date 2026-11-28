// UI-022 component test (the card's done-when: a component test with
// reduce-motion emulation): the sync spinner's animation is turned off
// when the OS "reduce motion" setting is on (spec §7.11 UI-022; the
// MAIN-030 spinner note). The enforcement itself is stylesheet-only —
// motion.css's universal `@media (prefers-reduced-motion: reduce)` gate
// and sync-summary.css's spinner-local reduced rule, both landed with
// T-363/T-367 — and the reading behind that shape is D-257: no
// component or composable knows the setting, so this spec mounts the
// real SyncPanel and reads computed styles with the OS state emulated.
//
// The stylesheets are asserted as shipped (the theme.spec.ts style:
// the stylesheet IS the artifact the webview renders); they are read
// from disk with node:fs and injected in main.css cascade order
// (motion.css before sync-summary.css — src/assets/main.css imports
// them at lines 61/99), because vitest stubs CSS imports. The border
// assertions need the theme's custom properties; a fixture `:root`
// provides two stand-in values — the contract is the accent→line flip
// (the static uniform ring), not the palette.
//
// Emulation: happy-dom's own device setting
// (`window.happyDOM.settings.device.prefersReducedMotion`), verified
// against the installed happy-dom 21.0.4 sources — MediaQueryItem.js:219-220
// reads it for matchMedia, CSSComputedStyle.js:298-304 consults it when
// evaluating `@media` rules during computed-style resolution, and the
// default is 'no-preference' (DefaultBrowserSettings.js:52). A
// hand-mocked matchMedia (the theme.spec.ts stub) would satisfy JS
// listeners but not stylesheet evaluation, so it cannot drive these
// assertions. Three engine quirks shape the oracles (probe runs pinned
// each against 21.0.4): the computed animation shorthand getter returns
// the authored cascade while shorthand-authored declarations do not
// expand into the longhand getters (state claims read `cs.animation`,
// the gate's caps read the longhand getters the gate authors itself);
// the `@media` membership is resolved per element at its first
// getComputedStyle and cached until invalidation (so each OS state is
// asserted on a fresh mount with the setting flipped BEFORE the first
// computation — never a same-element flip); and computed styles resolve
// only for connected elements (CSSComputedStyle.js:48), hence
// `attachTo: document.body`. A fourth, latent divergence is recorded
// but not exercised: MediaQueryList.js:59-62 ANDs a comma-separated
// prelude where a browser ORs it — the exact-prelude pin below keeps
// any such drift red. Pseudo-elements do not compute in
// happy-dom, so the pseudo coverage of the gate (the caret-btn::before
// transition is the app's other animation, D-257's inventory) is pinned
// at source level below.
//
// @ts-expect-error node builtins are outside the src tsconfig project —
// the theme.spec.ts preamble applies (vitest runs in Node, so the
// import resolves; the cue to remove the directive when node types are
// added).
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import SyncPanel from './SyncPanel.vue'
import { i18n } from '../../i18n'

const readSource = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8')

const motionCss = readSource('../../styles/motion.css')
const syncSummaryCss = readSource('../sync/sync-summary.css')
// The shipped route: without these imports the stylesheets above never
// reach the webview — the route itself is pinned in the source-pin
// section (the theme.spec.ts import-pin pattern, review P1-1).
const mainCss = readSource('../../assets/main.css')

/** Stand-in theme tokens: the contract is the flip, not the palette. */
const TOKEN_FIXTURE = ':root { --accent: #0a6cff; --line: #9aa3ad }'

// ---------------------------------------------------------------------------
// happy-dom device emulation
// ---------------------------------------------------------------------------

/** happy-dom's emulated OS device surface (IBrowserSettings.device). */
function device(): { prefersReducedMotion: string } {
  const emulated = (
    window as unknown as {
      happyDOM?: { settings?: { device?: { prefersReducedMotion?: unknown } } }
    }
  ).happyDOM?.settings?.device
  if (!emulated || typeof emulated.prefersReducedMotion !== 'string') {
    throw new Error(
      'reduce-motion emulation needs the happy-dom environment (vite.config.ts test.environment)',
    )
  }
  return emulated as { prefersReducedMotion: string }
}

// ---------------------------------------------------------------------------
// Harness: stylesheets injected once, a fresh mount per OS state
// ---------------------------------------------------------------------------

const injected: HTMLStyleElement[] = []
const mounted: VueWrapper[] = []

beforeAll(() => {
  for (const css of [TOKEN_FIXTURE, motionCss, syncSummaryCss]) {
    const style = document.createElement('style')
    style.textContent = css
    document.head.append(style)
    injected.push(style)
  }
})

afterEach(() => {
  // The file-level default: one test's OS state must not leak into the
  // next test's first computation.
  device().prefersReducedMotion = 'no-preference'
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

afterAll(() => {
  for (const style of injected.splice(0)) style.remove()
})

/** Mounts the panel attached to the document (computed styles need a
 * connected element — happy-dom returns an empty manager otherwise). */
function mountPanel(): VueWrapper {
  const wrapper = mount(SyncPanel, {
    attachTo: document.body,
    global: { plugins: [i18n] },
    props: { lastSyncAt: '19 Nov 2026, 14:32 (UTC+3)', dirtyProjects: 4 },
  })
  mounted.push(wrapper)
  return wrapper
}

function elOf(wrapper: VueWrapper, selector: string): HTMLElement {
  const el = wrapper.find(selector).element
  if (!(el instanceof HTMLElement)) throw new Error(`${selector} not rendered`)
  return el
}

function spinnerOf(wrapper: VueWrapper): HTMLElement {
  return elOf(wrapper, '.sync-spinner')
}

// ---------------------------------------------------------------------------
// The component states (UI-022's two arms)
// ---------------------------------------------------------------------------

describe('SyncPanel spinner motion (UI-022, D-257)', () => {
  it('animates under the default OS state: sync-spin runs, the gate idle', () => {
    // The premise of "turned off": with motion allowed the spinner
    // carries the shipped animation — the shorthand getter reads the
    // authored cascade back (happy-dom does not expand shorthands into
    // longhand getters, so the whole declaration is the oracle).
    const wrapper = mountPanel()
    const cs = window.getComputedStyle(spinnerOf(wrapper))
    expect(cs.animation).toBe('sync-spin 0.9s linear infinite')
    // The accent segment is half of the accent→line flip the reduce arm
    // asserts (review P2-3): the default ring must actually differ.
    expect(cs.borderBlockStartColor).toBe('#0a6cff')
    // The gate must be INACTIVE here, not merely present: an element
    // with no authored motion shows an empty transition-duration while
    // the gate is media-scoped, and 0.01ms if the gate ever leaks
    // outside the @media (review P2-2's unconditional-gate mutation).
    expect(window.getComputedStyle(elOf(wrapper, '.syncbar')).transitionDuration).toBe('')
  })

  it('turns the animation off under reduce motion: static ring, capped longhands', () => {
    device().prefersReducedMotion = 'reduce'
    const wrapper = mountPanel()
    const cs = window.getComputedStyle(spinnerOf(wrapper))
    // sync-summary.css's reduced rule: no spin …
    expect(cs.animation).toBe('none')
    // … and a uniform static ring (the accent segment swapped for the
    // line color — a stopped spinner must not read as mid-spin).
    expect(cs.borderBlockStartColor).toBe('#9aa3ad')
    // motion.css's universal gate caps the animation longhands with
    // !important — belt to the local rule's braces: even if a future
    // edit re-adds a name here, the gate holds the motion at 0.01ms × 1.
    expect(cs.animationDuration).toBe('0.01ms')
    expect(cs.animationIterationCount).toBe('1')
  })
})

// ---------------------------------------------------------------------------
// Source pins (the theme.spec.ts style): the gate's reach cannot be
// computed for pseudo-elements in happy-dom, so its shape is pinned on
// the shipped source — the files these tests read are the files the
// webview renders.
// ---------------------------------------------------------------------------

/** Removes CSS comments so prose cannot fake a declaration. */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

/** Returns the balanced `{…}` body of the first block whose header
 * contains `headerNeedle` (e.g. a `@media` condition). */
function extractBlock(css: string, headerNeedle: string): string {
  const header = css.indexOf(headerNeedle)
  if (header === -1) throw new Error(`block header not found: ${headerNeedle}`)
  const open = css.indexOf('{', header)
  let depth = 0
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++
    else if (css[i] === '}') {
      depth--
      if (depth === 0) return css.slice(open + 1, i)
    }
  }
  throw new Error(`unbalanced braces after: ${headerNeedle}`)
}

const REDUCED = 'prefers-reduced-motion: reduce'

describe('the shipped motion stylesheets (source pins)', () => {
  it('main.css ships both motion stylesheets, gate before spinner (the route into the app)', () => {
    // The computed assertions above inject the stylesheets by path; the
    // webview gets them only through main.css's imports. Dropping either
    // import would otherwise unwire the whole feature with every test
    // green (review P1-1; the theme.spec.ts import-pin pattern).
    const css = stripComments(mainCss)
    const motion = css.indexOf("@import '../styles/motion.css'")
    const spinner = css.indexOf("@import '../components/sync/sync-summary.css'")
    expect(motion, 'motion.css must be imported by main.css').toBeGreaterThan(-1)
    expect(spinner, 'sync-summary.css must be imported by main.css').toBeGreaterThan(-1)
    // The documented cascade order (motion first), now a checked fact.
    expect(motion).toBeLessThan(spinner)
  })

  it('motion.css gates every element and pseudo — animations and transitions alike', () => {
    const css = stripComments(motionCss)
    // Exactly one reduce block: the gate is the single switch point
    // (the spinner's local rule lives in its own stylesheet's block).
    expect(css.match(/@media[^{]*prefers-reduced-motion/g)?.length).toBe(1)
    // The prelude is pinned EXACTLY: a widened comma list would make the
    // gate apply in every OS state (happy-dom ANDs such lists — the
    // header's fourth quirk), capping motion for everyone.
    expect(css).toContain('@media (prefers-reduced-motion: reduce) {')
    const gate = extractBlock(css, REDUCED)
    // The universal selector with pseudos: the app's other animation
    // rides a ::before (the matrix caret-btn's transform transition,
    // D-257's inventory) — dropping a pseudo here would leave it
    // animating under reduce motion.
    expect(gate).toMatch(/^\s*\*,\s*\*::before,\s*\*::after\s*\{/)
    expect(gate).toContain('animation-duration: 0.01ms !important')
    expect(gate).toContain('animation-iteration-count: 1 !important')
    expect(gate).toContain('transition-duration: 0.01ms !important')
  })

  it('sync-summary.css reduces the spinner to a static uniform ring', () => {
    const css = stripComments(syncSummaryCss)
    const reduced = extractBlock(css, REDUCED)
    const rule = extractBlock(reduced, '.sync-spinner')
    expect(rule).toContain('animation: none')
    expect(rule).toContain('border-block-start-color: var(--line)')
    // The animation the default arm asserts actually moves: the
    // keyframes body is pinned too (review P3-1 — a deleted @keyframes
    // would otherwise leave a silently dead spinner green).
    expect(extractBlock(css, '@keyframes sync-spin')).toMatch(/to\s*\{[^}]*rotate:\s*360deg/)
  })
})
