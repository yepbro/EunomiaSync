// Theme behavior and contrast proofs (T-145, spec UI-021/NFR-019/NFR-022,
// §11.5/§12.4). Two acceptance criteria live here:
//
//  1. The OS theme switch reaches the app WITHOUT a restart: useOsTheme
//     (./theme.ts) subscribes to matchMedia('(prefers-color-scheme:
//     dark)') and flips <html data-theme> when the OS changes — the
//     tests below stub matchMedia and flip `matches` at runtime.
//  2. Text contrast >= 4.5:1 in BOTH themes: the palette (./theme.css)
//     is parsed here and every base text/background pair is checked with
//     the WCAG relative-luminance formula — no external dependency, the
//     checker itself is pinned against known WCAG reference pairs first.
//
// The CSS files are asserted as shipped: the stylesheet IS the artifact
// the webview renders, so a pair that fails here fails in the app. They
// are read from disk with node:fs — vitest's default css handling stubs
// CSS imports (plain, `?raw` and `?inline` all come back empty), and
// reading the source file needs no config change.
//
// @ts-expect-error node builtins are not part of the src tsconfig
// project (it declares no node types; adding them is a tsconfig change
// outside this task's file scope). At runtime vitest runs in Node, so
// the import resolves — once node types are added this directive
// becomes unused and typecheck FAILS until it is deleted (the cue to
// remove it).
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mountApp } from '../mount-app'
import { useOsTheme } from './theme'

const readSource = (name: string): string => readFileSync(new URL(name, import.meta.url), 'utf8')

// T-483: the component's own danger-mix percentage, read from the
// component's source — the mirror below recomputes whatever
// AppErrorAlert paints, so a mix retune flows into the expectations
// automatically (the manual "change the 10 in the call in step" is
// gone). Strict: a missed match fails the run loudly instead of
// silently testing a default.
const alertMixPct = (() => {
  const source = readSource('../components/AppErrorAlert.vue')
  const match = source.match(/var\(--danger\) (\d+)%/)
  if (!match) {
    throw new Error(
      'AppErrorAlert.vue: no `var(--danger) N%` color-mix found — the contrast mirror has nothing to recompute',
    )
  }
  return Number(match[1])
})()

const themeCss = readSource('./theme.css')
const mainCss = readSource('./main.css')
const mainTs = readSource('../main.ts')

// ---------------------------------------------------------------------------
// WCAG 2.x contrast math (https://www.w3.org/TR/WCAG21/#dfn-relative-luminance)
// ---------------------------------------------------------------------------

/** Linearizes one 8-bit sRGB channel per the WCAG definition. */
function channel(c8: number): number {
  const c = c8 / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

/** Relative luminance of a `#rrggbb` color. */
function luminance(hex: string): number {
  const digits = hex.slice(1)
  const [r, g, b] = [0, 2, 4].map((i) => channel(Number.parseInt(digits.slice(i, i + 2), 16)))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG contrast ratio of two `#rrggbb` colors (1..21, order-independent). */
function contrast(fg: string, bg: string): number {
  const l1 = luminance(fg)
  const l2 = luminance(bg)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

describe('WCAG contrast checker (pinned against reference pairs)', () => {
  it('black on white is exactly 21:1', () => {
    expect(contrast('#000000', '#ffffff')).toBe(21)
  })

  it('a color on itself is exactly 1:1', () => {
    expect(contrast('#123456', '#123456')).toBe(1)
  })

  it('detects the AA boundary: #767676 passes, #777777 fails on white', () => {
    // The classic WCAG reference pair: #767676 is the lightest gray that
    // still clears 4.5:1 on white (~4.54), #777777 does not (~4.48). A
    // checker that cannot reproduce both cannot be trusted for the
    // palette assertions below.
    expect(contrast('#767676', '#ffffff')).toBeGreaterThanOrEqual(4.5)
    expect(contrast('#777777', '#ffffff')).toBeLessThan(4.5)
  })
})

// ---------------------------------------------------------------------------
// theme.css parsing: comments out, blocks extracted, tokens collected
// ---------------------------------------------------------------------------

/** Removes CSS comments so prose examples cannot fake tokens. */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

/** Returns the declaration body of the first `{ … }` block after `selector`. */
function extractBlock(css: string, selector: string): string {
  const start = css.indexOf(selector)
  if (start === -1) throw new Error(`selector not found in stylesheet: ${selector}`)
  const open = css.indexOf('{', start)
  let depth = 0
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++
    else if (css[i] === '}') {
      depth--
      if (depth === 0) return css.slice(open + 1, i)
    }
  }
  throw new Error(`unbalanced braces after selector: ${selector}`)
}

/** Collects `--token: #rrggbb` pairs from a declaration block. */
function parseTokens(block: string): Record<string, string> {
  const tokens: Record<string, string> = {}
  for (const match of block.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\b/g)) {
    tokens[match[1]] = match[2].toLowerCase()
  }
  return tokens
}

const bareThemeCss = stripComments(themeCss)
const lightTokens = parseTokens(extractBlock(bareThemeCss, ':root'))
const darkTokens = parseTokens(extractBlock(bareThemeCss, "[data-theme='dark']"))
// The media-query fallback block (the pre-JS / no-JS dark paint).
const fallbackTokens = parseTokens(extractBlock(bareThemeCss, ":root:not([data-theme='light'])"))

/** Reads a token or fails loudly (a missing token would otherwise skip its contrast check). */
function token(theme: Record<string, string>, name: string): string {
  const value = theme[name]
  if (value === undefined) throw new Error(`theme token not defined: ${name}`)
  return value
}

// ---------------------------------------------------------------------------
// Palette structure
// ---------------------------------------------------------------------------

describe('theme.css palette structure', () => {
  it('keeps the documented token inventory in the light block', () => {
    expect(Object.keys(lightTokens).sort()).toEqual([
      'accent',
      'accent-soft',
      'accent-strong',
      'danger',
      'danger-strong',
      'focus-ring',
      'focus-ring-strong',
      'ink',
      'ink-muted',
      'ink-muted-strong',
      'line',
      'on-accent',
      'page',
      'surface',
      'surface-2',
      'warning',
      'warning-strong',
    ])
  })

  it('overrides every token in the dark block (no silent light fallbacks)', () => {
    // A token missing from [data-theme='dark'] silently keeps its light
    // value in the dark theme — this pins the two sets identical.
    expect(Object.keys(darkTokens).sort()).toEqual(Object.keys(lightTokens).sort())
  })

  it('ships a CSS-only dark fallback for the first paint (no white flash, no JS needed)', () => {
    // Before the JS bundle runs (and if it never runs), the OS setting
    // itself must paint the dark theme: the media-query fallback block
    // has to exist and carry EXACTLY the attribute block's values — two
    // hand-maintained dark sets drift, so they are pinned equal.
    expect(bareThemeCss).toMatch(/@media \(prefers-color-scheme: dark\)/)
    expect(fallbackTokens).toEqual(darkTokens)
  })

  it('declares color-scheme per theme so native UI (scrollbars, form controls) follows', () => {
    expect(extractBlock(bareThemeCss, ':root')).toMatch(/color-scheme:\s*light/)
    expect(extractBlock(bareThemeCss, "[data-theme='dark']")).toMatch(/color-scheme:\s*dark/)
    // The fallback block too: it alone rules the dark-OS first paint,
    // where native scrollbars/controls must already be dark.
    expect(extractBlock(bareThemeCss, ":root:not([data-theme='light'])")).toMatch(
      /color-scheme:\s*dark/,
    )
  })
})

// ---------------------------------------------------------------------------
// Contrast: every base text pair in both themes >= 4.5:1 (UI-021, NFR-019)
// ---------------------------------------------------------------------------

/** Text pairs: foreground token on background token, required >= 4.5:1. */
const TEXT_PAIRS: Array<[fg: string, bg: string]> = [
  ['ink', 'page'],
  ['ink', 'surface'],
  ['ink', 'surface-2'],
  ['ink-muted', 'page'],
  ['ink-muted', 'surface'],
  ['ink-muted', 'surface-2'],
  // The muted text ink on the matrix's tinted row states (T-222's
  // round-1 review): as a foreground it carries the standard pairs too.
  ['ink-muted-strong', 'page'],
  ['ink-muted-strong', 'surface'],
  ['ink-muted-strong', 'surface-2'],
  ['accent', 'page'],
  ['accent', 'surface'],
  ['accent', 'surface-2'],
  // The primary button and the soft accent background carry their own
  // label/foreground pairs (on-accent, accent-strong).
  ['accent-strong', 'accent-soft'],
  ['on-accent', 'accent-strong'],
  ['warning', 'page'],
  ['warning', 'surface'],
  ['warning', 'surface-2'],
  ['danger', 'page'],
  ['danger', 'surface'],
  ['danger', 'surface-2'],
  // The tinted chips' TEXT inks (T-222): as foregrounds they carry the
  // standard pairs too (they are small bold text on panels and chips).
  ['warning-strong', 'page'],
  ['warning-strong', 'surface'],
  ['warning-strong', 'surface-2'],
  ['danger-strong', 'page'],
  ['danger-strong', 'surface'],
  ['danger-strong', 'surface-2'],
  // focus-ring-strong is both a text ink (the revert chip) and a UI
  // accent: the text pairs are the binding ones (4.5:1), so it lists
  // here rather than among the 3:1 boundaries.
  ['focus-ring-strong', 'page'],
  ['focus-ring-strong', 'surface'],
  ['focus-ring-strong', 'surface-2'],
]

/** Non-text pairs (focus indicator, UI boundaries): required >= 3:1 (WCAG 1.4.11). */
const NON_TEXT_PAIRS: Array<[fg: string, bg: string]> = [
  ['focus-ring', 'page'],
  ['focus-ring', 'surface'],
  ['line', 'page'],
  ['line', 'surface'],
  // The primary button's fill against the panel it sits on: its visual
  // boundary must survive without a border.
  ['accent-strong', 'surface'],
]

describe.each([
  ['light', lightTokens],
  ['dark', darkTokens],
] as const)('%s theme contrast', (theme, tokens) => {
  it.each(TEXT_PAIRS)('%s on %s is at least 4.5:1', (fg, bg) => {
    const ratio = contrast(token(tokens, fg), token(tokens, bg))
    expect(ratio, `${theme}: ${fg} on ${bg} was ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5)
  })

  it.each(NON_TEXT_PAIRS)('%s on %s is at least 3:1 (non-text)', (fg, bg) => {
    const ratio = contrast(token(tokens, fg), token(tokens, bg))
    expect(ratio, `${theme}: ${fg} on ${bg} was ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(3)
  })

  it('leaves no token without a contrast pair', () => {
    // The pair lists are hand-maintained (they encode each token's
    // role): without this guard a NEW token could ship with zero
    // contrast coverage while every listed pair still passes.
    const covered = new Set([...TEXT_PAIRS, ...NON_TEXT_PAIRS].flat())
    for (const name of Object.keys(tokens)) {
      if (name === 'page' || name === 'surface') continue // backgrounds, not foregrounds
      expect(
        covered,
        `token --${name} has no contrast pair in TEXT_PAIRS/NON_TEXT_PAIRS`,
      ).toContain(name)
    }
  })
})

// The AppErrorAlert's surfaces cross-checked against the shell's --ink
// text color (the T-143 contract, recomputed per T-449/D-400): the
// alert background is no longer a component literal — the scoped styles
// paint the danger-over-surface mix at the percentage read below
// (alertMixPct), the house soft-danger surface — so the mirror below
// recomputes that mix
// from the SHIPPED theme.css tokens parsed above (opaque sRGB colors
// mix per gamma-encoded channel and round to nearest: plain byte math;
// a ±1/255 rounding difference cannot move an AA margin). A token
// retune flows into the check automatically, and so does a mix
// retune: the component's percentage is read from its source
// (alertMixPct, T-483) — no hand-synced 10 left here. The envelope
// <pre> background stays a component literal per theme. The alert
// surface rides the tokens, so it follows the data-theme attribute;
// the envelope override still switches on the raw media query in the
// component's own styles — the D-117 follow-up (move it to the
// attribute) stays on its owner's plate.
describe('AppErrorAlert surfaces keep AA contrast against the theme ink', () => {
  /** `color-mix(in srgb, a pct%, b)` for two opaque colors: per-channel
   * sRGB byte interpolation (gamma-encoded — CSS's srgb mixing space),
   * rounded to nearest. */
  function mixSrgb(a: string, pct: number, b: string): string {
    const channel = (hex: string, i: number): number => Number.parseInt(hex.slice(1 + i, 3 + i), 16)
    const mixed = [0, 2, 4].map((i) =>
      Math.round((pct / 100) * channel(a, i) + (1 - pct / 100) * channel(b, i)),
    )
    return `#${mixed.map((n) => n.toString(16).padStart(2, '0')).join('')}`
  }

  it('mixSrgb reproduces reference vectors before the mirrors may trust it', () => {
    // The contrast checker's own standard (a reimplemented formula is
    // pinned before it feeds assertions): the 50% black-over-white
    // midpoint #808080, plus two reference mixes (a 10% sample) that
    // pin the formula's slices and rounding. An edit to the slices or
    // the rounding turns these red before the palette checks drift.
    expect(mixSrgb('#000000', 50, '#ffffff')).toBe('#808080')
    expect(mixSrgb('#d52222', 10, '#ffffff')).toBe('#fbe9e9')
    expect(mixSrgb('#f87171', 10, '#16213a')).toBe('#2d2940')
  })

  /** The alert background: the component's danger-over-surface mix
   * (the percentage read from the component's source — alertMixPct). */
  const alertBackground = (tokens: Record<string, string>): string =>
    mixSrgb(token(tokens, 'danger'), alertMixPct, token(tokens, 'surface'))

  const alertSurfaces: Record<'light' | 'dark', { ink: string; surfaces: string[] }> = {
    light: { ink: token(lightTokens, 'ink'), surfaces: [alertBackground(lightTokens), '#f3f4f6'] },
    dark: { ink: token(darkTokens, 'ink'), surfaces: [alertBackground(darkTokens), '#1f1f1f'] },
  }

  // One source of truth: the rows are driven from alertSurfaces, so the
  // mirror table above is the only place to update.
  const alertCases = (['light', 'dark'] as const).flatMap((theme) =>
    alertSurfaces[theme].surfaces.map((surface) => ({
      theme,
      ink: alertSurfaces[theme].ink,
      surface,
    })),
  )

  it.each(alertCases)(
    '$theme alert surface $surface holds 4.5:1 with the theme ink',
    ({ ink, surface }) => {
      const ratio = contrast(ink, surface)
      expect(ratio, `ink ${ink} on ${surface} was ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(
        4.5,
      )
    },
  )
})

// ---------------------------------------------------------------------------
// Tinted status chips keep AA on their own tints (T-222, UI-021)
// ---------------------------------------------------------------------------
//
// The chip family (sync summary badges and counters, the per-row
// statuses, the history ops, the activity results, the scan reasons)
// paints its background as `color-mix(in srgb, var(--base) N%,
// var(--surface))` and its TEXT as a `--*-strong` token (T-222's axe
// finding: the base token on its own tint sat at 4.39–4.49:1 in light
// — below AA). This mirror recomputes each chip's real pair the way
// the AppErrorAlert mirror above does: the tint percentage is READ
// from the shipped component stylesheet (a retune flows in
// automatically; a missing pattern throws instead of skipping), and
// the colors come from the parsed theme tokens. Falsifiable against
// the WCAG formula: reverting a chip's text to its base token reddens
// here (light: 4.39–4.49 < 4.5) before the next e2e axe run would.

// Route through readSource (a bare identifier in new URL): a template
// literal as the new URL first argument would trigger vite's
// asset-import-meta-url rewrite (a non-recursive glob lookup that
// answers undefined for the nested path — the ENOENT this shape once
// produced under vitest).
const readComponentCss = (name: string): string => readSource(`../components/${name}`)

/** The chip rules the tint mirror covers: the stylesheet relative to
 *  src/components, the rule's class selector, and the BASE token the
 *  chip tints its background with. The strong text token is derived
 *  from the base (`<base>-strong`). */
const CHIP_TINT_RULES: Array<{ css: string; selector: string; base: string }> = [
  { css: 'sync/sync-summary.css', selector: '.ss-run-badge--partial', base: 'warning' },
  { css: 'sync/sync-summary.css', selector: '.ss-run-badge--failed', base: 'danger' },
  { css: 'sync/sync-summary.css', selector: '.ss-count--skipped', base: 'warning' },
  { css: 'sync/sync-summary.css', selector: '.ss-count--failed', base: 'danger' },
  { css: 'sync/sync-summary.css', selector: '.ss-st--skipped', base: 'warning' },
  { css: 'sync/sync-summary.css', selector: '.ss-st--failed', base: 'danger' },
  { css: 'library/history.css', selector: '.hist-op--hide', base: 'warning' },
  { css: 'library/history.css', selector: '.hist-op--delete', base: 'danger' },
  { css: 'library/history.css', selector: '.hist-op--revert', base: 'focus-ring' },
  { css: 'activity/activity.css', selector: '.act-res--skipped', base: 'warning' },
  { css: 'activity/activity.css', selector: '.act-res--error', base: 'danger' },
  { css: 'projects/scan.css', selector: '.scan-reason--warn', base: 'warning' },
  { css: 'projects/scan.css', selector: '.scan-reason--bad', base: 'danger' },
]

describe('tinted status chips keep AA on their own tints (T-222)', () => {
  /** `color-mix(in srgb, a pct%, b)` for two opaque colors: per-channel
   * sRGB byte interpolation (gamma-encoded — CSS's srgb mixing space),
   * rounded to nearest. Same arithmetic as the AppErrorAlert mirror. */
  function mixSrgb(a: string, pct: number, b: string): string {
    const pa = [1, 3, 5].map((i) => Number.parseInt(a.slice(i, i + 2), 16))
    const pb = [1, 3, 5].map((i) => Number.parseInt(b.slice(i, i + 2), 16))
    const mixed = pa.map((channelA, index) => {
      const value = Math.round((channelA * pct + pb[index]! * (100 - pct)) / 100)
      return Math.min(255, Math.max(0, value))
    })
    return `#${mixed.map((v) => v.toString(16).padStart(2, '0')).join('')}`
  }

  /** The chip's declared TEXT ink and tint percentage, read from the
   *  shipped stylesheet: `color: var(--base-strong)` and the
   *  `color-mix` percentage (`var(--base) N%`). Strict on both: a rule
   *  that lost its color-mix, or whose text reverted to the base token
   *  (the T-222 defect itself), fails loudly instead of testing a stale
   *  number. The body is the first block after the selector — comma
   *  selector lists (one body shared by two selectors) match the same
   *  way. */
  function chipRule(css: string, selector: string, base: string): { ink: string; pct: number } {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const rule = stripComments(css).match(new RegExp(`${escaped}[^{}]*\\{([^}]*)\\}`))
    if (rule === null) throw new Error(`chip rule not found in stylesheet: ${selector}`)
    const color = rule[1]!.match(/color:\s*var\(--([\w-]+)\)/)
    if (color === null) throw new Error(`chip rule ${selector} declares no color token`)
    const mix = rule[1]!.match(new RegExp(`var\\(--${base}\\)\\s+(\\d+)%`))
    if (mix === null) {
      throw new Error(`chip rule ${selector} mixes no var(--${base}) percentage`)
    }
    return { ink: color[1]!, pct: Number(mix[1]) }
  }

  const chipCases = CHIP_TINT_RULES.flatMap(({ css, selector, base }) =>
    (['light', 'dark'] as const).map((theme) => ({
      theme,
      css,
      selector,
      base,
    })),
  )

  it.each(chipCases)(
    '$theme $selector text holds 4.5:1 on its own tint',
    ({ theme, css, selector, base }) => {
      const tokens = theme === 'light' ? lightTokens : darkTokens
      const surface = token(tokens, 'surface')
      const { ink, pct } = chipRule(readComponentCss(css), selector, base)
      // The rule must declare the strong ink (the base token on its own
      // tint is the T-222 defect this mirror exists to keep dead).
      expect(ink, `${selector} must text with --${base}-strong, declares --${ink}`).toBe(
        `${base}-strong`,
      )
      const tint = mixSrgb(token(tokens, base), pct, surface)
      const ratio = contrast(token(tokens, ink), tint)
      expect(
        ratio,
        `${theme}: ${selector} text on its tint was ${ratio.toFixed(2)}:1`,
      ).toBeGreaterThanOrEqual(4.5)
    },
  )
})

// ---------------------------------------------------------------------------
// The matrix's tinted row states keep AA for their muted texts (T-222
// round-1 P1-1)
// ---------------------------------------------------------------------------
//
// The changed cell's "(changed)" suffix and the muted row texts on the
// selected/drag-tinted rows ride --ink-muted-strong (see theme.css):
// the base --ink-muted sat below AA on those tints in light (3.63 on
// --cell-changed, 4.33 on --row-selected, 4.19 on --row-drop). The
// TINTS are decorative values (base.css, deliberately outside the
// token system — theme.css's own doctrine), so this mirror reads their
// literals from base.css per theme block and the declared inks from
// the shipped component stylesheets — the AppErrorAlert/chip mirror
// shape again. Red on either arm: reverting a rule's ink to the base
// token, or a tint retune that drags the pair under AA.

const baseCss = readSource('../styles/base.css')
const matrixCellsCss = readComponentCss('matrix/matrix-cells.css')
const matrixStatesCss = readComponentCss('matrix/matrix-states.css')

/** The tints the matrix paints under its text: `--tint: #rrggbb` per
 *  theme block, read from base.css (the decorative tints' home). */
function tintToken(block: string, name: string): string {
  const match = extractBlock(stripComments(baseCss), block).match(
    new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`),
  )
  if (match === null) throw new Error(`no ${name} tint in the ${block} block of base.css`)
  return match[1]!.toLowerCase()
}

/** The single `color: var(--token)` a rule declares, read strictly. */
function declaredInk(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const rule = stripComments(css).match(new RegExp(`${escaped}[^{}]*\\{([^}]*)\\}`))
  if (rule === null) throw new Error(`rule not found: ${selector}`)
  const color = rule[1]!.match(/color:\s*var\(--([\w-]+)\)/)
  if (color === null) throw new Error(`rule ${selector} declares no color token`)
  return color[1]!
}

describe('muted texts keep AA on the matrix tinted states (T-222 round 1)', () => {
  const TINTS = ['cell-changed', 'row-selected', 'row-drop'] as const

  const inkCases = (['light', 'dark'] as const).flatMap((theme) =>
    TINTS.map((tint) => ({
      theme,
      tint,
      block: theme === 'light' ? ':root' : "[data-theme='dark']",
    })),
  )

  it.each(inkCases)('$theme the muted ink holds 4.5:1 on --$tint', ({ theme, tint, block }) => {
    // The suffix's rule must declare the strong muted ink (the base
    // token on the changed tint is the reviewed defect, 3.63:1).
    const ink = declaredInk(matrixCellsCss, '.cell-changed-mark')
    expect(ink, '.cell-changed-mark must text with --ink-muted-strong').toBe('ink-muted-strong')
    // The lift rule for the selected/drag states must declare it too.
    const liftInk = declaredInk(matrixStatesCss, '.grid-body .matrix-row.row-selected .caret')
    expect(liftInk, 'the tinted-row lift rule must use --ink-muted-strong').toBe('ink-muted-strong')
    const tokens = theme === 'light' ? lightTokens : darkTokens
    const background = tintToken(block, tint)
    const ratio = contrast(token(tokens, ink), background)
    expect(
      ratio,
      `${theme}: --${ink} on --${tint} was ${ratio.toFixed(2)}:1`,
    ).toBeGreaterThanOrEqual(4.5)
  })
})

// ---------------------------------------------------------------------------
// main.css: utilities mapping + the app-wide a11y norms (UI-021/NFR-022)
// ---------------------------------------------------------------------------

describe('main.css base layer', () => {
  it('loads the palette (main.css imports theme.css, main.ts imports main.css)', () => {
    // The palette's only route into the app: drop either import and every
    // utility resolves an undefined custom property while every other
    // test here stays green (they read the files directly).
    expect(stripComments(mainCss)).toMatch(/@import\s+'\.\/theme\.css'/)
    expect(mainTs).toMatch(/import\s+'\.\/assets\/main\.css'/)
  })

  it('maps every palette token to Tailwind utilities (@theme inline)', () => {
    // A token without its --color-* mapping silently has no bg-, text-
    // or border- class — screens would fall back to unstyled defaults.
    const css = stripComments(mainCss)
    for (const name of Object.keys(lightTokens)) {
      expect(css).toMatch(new RegExp(`--color-${name}:\\s*var\\(--${name}\\)`))
    }
  })

  it("keys Tailwind's dark: variant on the data-theme attribute (single switch point)", () => {
    // No dark: consumer exists yet (the shell uses only theme-agnostic
    // tokens); this pin keeps the variant on the attribute switch so the
    // first screen that uses dark: utilities joins the single-switch
    // design instead of silently reverting to the raw media query.
    expect(stripComments(mainCss)).toMatch(/@custom-variant dark[^;]*\[data-theme=['"]dark['"]\]/)
  })

  it('ships a global visible focus ring (UI-021)', () => {
    expect(stripComments(mainCss)).toMatch(
      /:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--focus-ring\)[^}]*outline-offset:\s*2px/,
    )
  })

  it('enforces the 24px minimum for interactive controls (NFR-022)', () => {
    const css = stripComments(mainCss)
    const rule = css.match(/([^{}]+)\{[^}]*min-height:\s*1\.5rem[^}]*min-width:\s*1\.5rem/)
    if (rule === null) throw new Error('no min-height/min-width 1.5rem rule found in main.css')
    const selector = rule[1]
    for (const control of ['button', "[role='button']", 'summary', 'input', 'select', 'textarea']) {
      expect(selector, `tap-target rule must cover <${control}>`).toContain(control)
    }
  })
})

// ---------------------------------------------------------------------------
// useOsTheme: live OS theme switching without a restart
// ---------------------------------------------------------------------------

type ChangeListener = (event: { matches: boolean }) => void

/** A controllable matchMedia('(prefers-color-scheme: dark)') stand-in. */
function stubPrefersColorScheme(initial: boolean) {
  const listeners = new Set<ChangeListener>()
  const mql = {
    matches: initial,
    addEventListener(type: string, listener: ChangeListener) {
      if (type === 'change') listeners.add(listener)
    },
    removeEventListener(type: string, listener: ChangeListener) {
      if (type === 'change') listeners.delete(listener)
    },
    /** Simulates the user flipping the OS theme while the app runs. */
    flipTo(next: boolean) {
      mql.matches = next
      for (const listener of listeners) listener({ matches: next })
    },
  }
  vi.stubGlobal('matchMedia', () => mql)
  return mql
}

const themeAttribute = (): string | undefined => document.documentElement.dataset.theme

afterEach(() => {
  vi.unstubAllGlobals()
  delete document.documentElement.dataset.theme
})

describe('useOsTheme', () => {
  it.each([
    [false, 'light'],
    [true, 'dark'],
  ])('applies the OS theme on boot (prefers dark = %s → %s)', (prefersDark, expected) => {
    stubPrefersColorScheme(prefersDark)
    useOsTheme()
    expect(themeAttribute()).toBe(expected)
  })

  it('switches the theme when the OS setting changes at runtime — no reload', () => {
    // UI-021's live-switch criterion: the attribute (and with it every
    // theme token and dark: utility) flips on the matchMedia change
    // event, inside the already-running app.
    const mql = stubPrefersColorScheme(false)
    useOsTheme()
    expect(themeAttribute()).toBe('light')
    mql.flipTo(true)
    expect(themeAttribute()).toBe('dark')
    mql.flipTo(false)
    expect(themeAttribute()).toBe('light')
  })

  it('stops reacting after teardown (listener removed, attribute cleared)', () => {
    const mql = stubPrefersColorScheme(false)
    const teardown = useOsTheme()
    teardown()
    expect(themeAttribute()).toBeUndefined()
    mql.flipTo(true)
    expect(themeAttribute()).toBeUndefined()
  })

  it('is a no-op without matchMedia: the app keeps its light tokens', () => {
    vi.stubGlobal('matchMedia', undefined)
    useOsTheme()
    expect(themeAttribute()).toBeUndefined()
  })
})

describe('App wiring (the shell owns the theme bridge)', () => {
  // The shell mounts through the shared helper (mount-app.ts): the
  // DEV-guarded seed import App.vue starts in onMounted is awaited
  // before mount and flushed after it, so unmount below cannot leave
  // the barrel loading into Vitest's environment teardown (the exit-1
  // race D-218 fixed in App.spec.ts — shared here since 2026-11-26).
  it('mounts with data-theme already applied', async () => {
    stubPrefersColorScheme(false)
    const wrapper = await mountApp()
    expect(themeAttribute()).toBe('light')
    wrapper.unmount()
    expect(themeAttribute()).toBeUndefined()
  })

  it('mounts dark when the OS prefers dark, and follows a live OS switch', async () => {
    const mql = stubPrefersColorScheme(true)
    const wrapper = await mountApp()
    expect(themeAttribute()).toBe('dark')
    mql.flipTo(false)
    expect(themeAttribute()).toBe('light')
    wrapper.unmount()
  })
})
