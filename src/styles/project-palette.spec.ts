// The shipped project palette's contrast and structure proofs (T-146,
// DB-040/DB-041, NFR-020/UI-021). The acceptance criterion lives here:
// every one of DB-040's twelve colors passes a label-text contrast of
// at least 4.5:1 in BOTH themes.
//
// The oracle is the WCAG relative-luminance formula and NFR-020's
// 4.5:1 number — nothing computed from the palette module: the CSS
// files are asserted as shipped (the stylesheet IS the artifact the
// webview renders, so a pair that fails here fails in the app), read
// from disk with node:fs exactly like src/assets/theme.spec.ts does —
// vitest's default css handling stubs CSS imports, and reading the
// source file needs no config change. The background values come from
// the shipped theme.css (page, surface, surface-2 per theme), so the
// proof is against the app's real text backgrounds, not stand-ins.
//
// @ts-expect-error node builtins are not part of the src tsconfig
// project (it declares no node types; adding them is a tsconfig change
// outside this task's file scope). At runtime vitest runs in Node, so
// the import resolves — once node types are added this directive
// becomes unused and typecheck FAILS until it is deleted (the cue to
// remove it).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  PROJECT_COLORS,
  PROJECT_COLOR_BG_CLASSES,
  PROJECT_COLOR_TEXT_CLASSES,
} from '../lib/project-colors'

const readSource = (name: string): string => readFileSync(new URL(name, import.meta.url), 'utf8')

const paletteCss = readSource('./project-palette.css')
const themeCss = readSource('../assets/theme.css')
const mainCss = readSource('../assets/main.css')
const paletteModule = readSource('../lib/project-colors.ts')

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
// project-palette.css parsing: comments out, blocks extracted, tokens collected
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

const barePaletteCss = stripComments(paletteCss)
const bareThemeCss = stripComments(themeCss)

const lightTokens = parseTokens(extractBlock(barePaletteCss, ':root'))
const darkTokens = parseTokens(extractBlock(barePaletteCss, "[data-theme='dark']"))
// The media-query fallback block (the pre-JS / no-JS dark paint).
const fallbackTokens = parseTokens(extractBlock(barePaletteCss, ":root:not([data-theme='light'])"))

// The chrome tokens the palette's label text is painted onto, per theme.
const chromeLight = parseTokens(extractBlock(bareThemeCss, ':root'))
const chromeDark = parseTokens(extractBlock(bareThemeCss, "[data-theme='dark']"))

/** Reads a token or fails loudly (a missing token would otherwise skip its contrast check). */
function token(theme: Record<string, string>, name: string): string {
  const value = theme[name]
  if (value === undefined) throw new Error(`token not defined: ${name}`)
  return value
}

/** The `proj-<name>` token a member maps to. */
const projToken = (member: string): string => `proj-${member}`

// ---------------------------------------------------------------------------
// Palette structure: the three-block pattern, DB-040's inventory and order
// ---------------------------------------------------------------------------

describe('project-palette.css palette structure', () => {
  it("defines exactly DB-040's twelve members in the light block, in the spec's order", () => {
    // parseTokens keeps declaration order, so this pins the stylesheet's
    // order to PROJECT_COLORS — which project-colors.spec.ts pins to the
    // DB-040 literal. One vocabulary, one order, both ends.
    expect(Object.keys(lightTokens)).toEqual([...PROJECT_COLORS].map(projToken))
  })

  it('overrides every member in the dark block (no silent light fallbacks)', () => {
    // A token missing from [data-theme='dark'] silently keeps its light
    // value in the dark theme — this pins the two sets complete.
    expect(Object.keys(darkTokens)).toEqual(Object.keys(lightTokens))
  })

  it('ships a CSS-only dark fallback for the first paint (no white flash, no JS needed)', () => {
    // Before the JS bundle runs (and if it never runs), the OS setting
    // itself must paint the dark theme: the media-query fallback block
    // has to exist and carry EXACTLY the attribute block's values — two
    // hand-maintained dark sets drift, so they are pinned equal.
    expect(barePaletteCss).toMatch(/@media \(prefers-color-scheme: dark\)/)
    expect(fallbackTokens).toEqual(darkTokens)
  })

  it.each([...PROJECT_COLORS])('gives %s a dark value distinct from its light one', (member) => {
    // A member whose dark "override" copies the light value would be
    // unreadable on dark surfaces; the contrast rows below would catch
    // it too, this one names the cause directly.
    const light = token(lightTokens, projToken(member))
    const dark = token(darkTokens, projToken(member))
    expect(dark, `proj-${member}: dark ${dark} equals light ${light}`).not.toBe(light)
  })
})

// ---------------------------------------------------------------------------
// Contrast: every member as label text on every app text background,
// in both themes, >= 4.5:1 (DB-040's clause, NFR-020/UI-021's AA bar)
// ---------------------------------------------------------------------------

/** The text backgrounds label text is painted onto, and where they live. */
const TEXT_BACKGROUNDS = ['page', 'surface', 'surface-2'] as const

describe('the contrast grid is complete', () => {
  it('pins the background list (dropping one would silently shrink the grid)', () => {
    // The grid rows are member × background; the member count is pinned
    // by the inventory test above, this pins the background side —
    // without it, deleting an entry here deletes 24 assertions and
    // every remaining test stays green.
    expect([...TEXT_BACKGROUNDS]).toEqual(['page', 'surface', 'surface-2'])
  })
})

describe.each([
  ['light', lightTokens, chromeLight],
  ['dark', darkTokens, chromeDark],
] as const)('%s theme label-text contrast (DB-040, >= 4.5:1)', (theme, proj, chrome) => {
  it.each([...PROJECT_COLORS].flatMap((member) => TEXT_BACKGROUNDS.map((bg) => ({ member, bg }))))(
    '$member on $bg is at least 4.5:1',
    ({ member, bg }) => {
      const fg = token(proj, projToken(member))
      const ratio = contrast(fg, token(chrome, bg))
      expect(
        ratio,
        `${theme}: proj-${member} (${fg}) on ${bg} was ${ratio.toFixed(2)}:1`,
      ).toBeGreaterThanOrEqual(4.5)
    },
  )
})

// ---------------------------------------------------------------------------
// The Tailwind chain: token -> @theme inline mapping -> class literals
// ---------------------------------------------------------------------------

describe('the Tailwind chain', () => {
  it('imports the palette stylesheet from main.css (the one route into the cascade)', () => {
    // The spec reads project-palette.css directly, so every other test
    // here stays green if the import is dropped — and then every
    // --proj-* declaration is gone from the bundle while the utilities
    // keep resolving an undefined variable (the theme.spec.ts mirror
    // guards the same hole for the shell palette).
    expect(stripComments(mainCss)).toMatch(/@import\s+'\.\.\/styles\/project-palette\.css'/)
  })

  it('maps every member inside the @theme inline block (the only placement that emits utilities)', () => {
    // A member without its mapping silently has no text-/bg-proj-<name>
    // utility; and the mapping only generates one when it sits INSIDE
    // the @theme block — the same declaration anywhere else is a plain
    // custom property Tailwind never turns into a utility. So the block
    // is extracted, not the whole file scanned, and the `inline`
    // modifier is pinned with it (main.css's docs: `inline` keeps the
    // var() reference, so classes re-resolve live on the theme flip).
    const bare = stripComments(mainCss)
    expect(bare).toMatch(/@theme inline\s*\{/)
    const themeBlock = extractBlock(bare, '@theme')
    for (const member of PROJECT_COLORS) {
      expect(themeBlock).toMatch(new RegExp(`--color-proj-${member}:\\s*var\\(--proj-${member}\\)`))
    }
  })

  it('spells every class as a literal in the TS module (Tailwind scans full names only)', () => {
    // Tailwind's scanner generates only utilities whose full class
    // names appear in the scanned sources: a computed
    // `text-proj-${name}` would ship no CSS. The quoted literal in
    // comment-stripped source is the safelist proof — a template
    // literal or a comment mention does not match.
    const source = paletteModule.replace(/\/\*[\s\S]*?\*\//g, '')
    for (const member of PROJECT_COLORS) {
      expect(source).toContain(`'${PROJECT_COLOR_TEXT_CLASSES[member]}'`)
      expect(source).toContain(`'${PROJECT_COLOR_BG_CLASSES[member]}'`)
    }
  })
})

// ---------------------------------------------------------------------------
// The step-aside rule: no palette value byte-identifies a chrome token
// ---------------------------------------------------------------------------

describe('the palette stays off the chrome tokens', () => {
  // The documented shade selection (DECISIONS.md, D-258) steps past a
  // stock shade whenever it would byte-identify a theme token in the
  // same theme — red/blue/slate's dark 400s are the dark --danger,
  // --focus-ring and --ink-muted, blue's light 600 is the light
  // --focus-ring. This pin keeps the rule true: retuning a chrome
  // token into a palette value (or vice versa) fails here until the
  // palette consciously steps aside again.
  it.each([
    ['light', lightTokens, chromeLight],
    ['dark', darkTokens, chromeDark],
  ] as const)('reuses no %s theme token value', (theme, proj, chrome) => {
    const chromeValues = new Set(Object.values(chrome))
    for (const member of PROJECT_COLORS) {
      const value = token(proj, projToken(member))
      expect(
        chromeValues.has(value),
        `${theme}: proj-${member} (${value}) byte-identifies a theme token`,
      ).toBe(false)
    }
  })
})
