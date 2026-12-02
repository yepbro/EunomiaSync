import { describe, expect, it } from 'vitest'
import { i18n } from './index'

// The message-catalog contract (UI-020): nested feature keys, named
// interpolation, and vue-i18n pipe plurals (its CLDR plural-rule message
// format — "ICU plurals" in the spec's wording). With `legacy: false`
// the global instance is a Composer, the same object components reach
// through `useI18n()`.
const { t, n, te } = i18n.global

describe('i18n message catalog (en)', () => {
  it('resolves nested feature-namespace keys', () => {
    expect(t('app.title')).toBe('EunomiaSync')
    expect(t('app.logoAlt.vite')).toBe('Vite logo')
  })

  it('interpolates named parameters', () => {
    expect(t('app.versionLine', { version: '0.1.0' })).toBe('v0.1.0')
  })

  it('pluralizes the zero/one/other forms (1/2/5 and 0)', () => {
    expect(t('app.trackedProjects', 0)).toBe('no projects tracked yet')
    expect(t('app.trackedProjects', 1)).toBe('1 project tracked')
    expect(t('app.trackedProjects', 2)).toBe('2 projects tracked')
    expect(t('app.trackedProjects', 5)).toBe('5 projects tracked')
  })

  it('formats interpolated counts with the locale number format', () => {
    // The count line interpolates `n(count)` — 1000 must read "1,000",
    // not "1000" (UI-020's locale-aware wording; spec scale is 2000).
    expect(t('app.trackedProjects', { count: n(1000) }, 1000)).toBe('1,000 projects tracked')
  })
})

// A missing key renders as the literal key string (vue-i18n only warns),
// and neither vue-i18n's generics nor vue-tsc reject an unknown key —
// so this is the typo gate: every `t('…')` string literal used in a
// `.vue` template must exist in the catalog. Intentionally a raw-source
// scan (comments are stripped first) rather than an AST walk: it covers
// template and `<script setup>` call sites with zero parser plumbing.
// Known false negatives, accepted: an aliased `t` (`const { t: tr }`)
// and dynamically built keys are invisible to the regex. Dynamically
// built keys — keys reaching `t()` through a table
// (`t(table[member])`) — are covered at compile time instead: every
// such table is typed `satisfies Record<Enum, CatalogKey>` (the type
// lives in src/i18n/index.ts; ActivityDialog's date-presets list, the
// one non-Record holder, types its key field `CatalogKey`), so a typo
// or a renamed key there fails `vue-tsc`; a planted typo in a literal
// `t('…')` is caught by this scan either way.
const T_CALL_LITERAL = /\bt\(\s*(['"])([^'"\n]+)\1/g

// The same blind spot in attribute form: AppErrorAlert's `contextKey`
// prop carries a catalog key (`context-key="…"` in templates — the
// error-context line under the alert), and the prop is typed plain
// `string`, not `CatalogKey`, so vue-tsc cannot reject a typo there.
// The scan lifts the attribute's string literal with the same
// raw-source pass (comments stripped first) and checks it against the
// catalog. The lookbehind keeps non-literal forms out:
// `:context-key="expr"` / `v-bind:context-key="expr"` carry an
// expression, not a key literal, and `data-context-key` is a different
// attribute — matching either would flag non-keys as missing.
// Expression-valued bindings stay the same accepted false-negative
// class as the `t()` scan above; every context-key site in the tree
// today is a static literal (grep-verified, T-441). One more scan
// blind spot, gated at lint since T-476 (review round 1, T-441): the
// camelCase prop spelling
// `contextKey="…"` is a legal attribute (Vue's compiler preserves the
// name, the runtime camelizes it into the prop) and the scan sees only
// the kebab spelling — repo style is kebab and no such site exists
// (grep-verified); since T-476 `vue/attribute-hyphenation` is an
// error, the lint gate is what forbids the form the scan cannot see.
// Extending the regex
// to the camelCase form is not possible without a parser (inside
// `<script setup>` `contextKey` is an ordinary identifier), so a
// dynamic `:context-key` binding stays the general escape hatch.
const CONTEXT_KEY_ATTR = /(?<![\w:.-])context-key\s*=\s*(['"])([^'"\n]+)\1/g

/** Line/block/HTML comments, where a `t('…')` mention is not a usage. */
const COMMENTS = /<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm

// All .vue templates under src/, as raw sources (Vite glob — no Node
// types needed; covers future components automatically).
const VUE_SOURCES: Record<string, string> = import.meta.glob('../**/*.vue', {
  query: '?raw',
  import: 'default',
  eager: true,
})

// Both literal patterns capture the key as match group 2.
function literalsIn(source: string, pattern: RegExp): string[] {
  const keys: string[] = []
  const withoutComments = source.replace(COMMENTS, '')
  for (const match of withoutComments.matchAll(pattern)) keys.push(match[2])
  return keys
}

function tLiteralsIn(source: string): string[] {
  return literalsIn(source, T_CALL_LITERAL)
}

function contextKeyLiteralsIn(source: string): string[] {
  return literalsIn(source, CONTEXT_KEY_ATTR)
}

describe('catalog coverage (every t() literal in .vue templates exists)', () => {
  it('scans the .vue templates and finds at least one t() literal', () => {
    const keys = Object.values(VUE_SOURCES).flatMap((source) => tLiteralsIn(source))
    expect(Object.keys(VUE_SOURCES).length).toBeGreaterThan(0)
    expect(keys.length).toBeGreaterThan(0)
  })

  it('resolves every t() literal against the catalog', () => {
    const missing: string[] = []
    for (const [file, source] of Object.entries(VUE_SOURCES)) {
      for (const key of tLiteralsIn(source)) {
        if (!te(key)) missing.push(`${key} (used in ${file})`)
      }
    }
    expect(missing).toEqual([])
  })
})

describe('catalog coverage (every context-key literal in .vue templates exists)', () => {
  it('scans the .vue templates and finds at least one context-key literal', () => {
    const keys = Object.values(VUE_SOURCES).flatMap((source) => contextKeyLiteralsIn(source))
    expect(keys.length).toBeGreaterThan(0)
  })

  it('resolves every context-key literal against the catalog', () => {
    const missing: string[] = []
    for (const [file, source] of Object.entries(VUE_SOURCES)) {
      for (const key of contextKeyLiteralsIn(source)) {
        if (!te(key)) missing.push(`${key} (used in ${file})`)
      }
    }
    expect(missing).toEqual([])
  })

  // Falsifiability pin: a planted nonexistent key in a fixture source
  // must be extracted by the scan AND rejected by the same catalog
  // oracle the coverage loop applies — a break in either the regex or
  // the oracle turns this test red.
  it('flags a planted nonexistent context-key (mutation pin)', () => {
    const planted = '<AppErrorAlert :error="e" context-key="test.plantedTypo" />'
    const keys = contextKeyLiteralsIn(planted)
    expect(keys).toEqual(['test.plantedTypo'])
    expect(keys.filter((key) => !te(key))).toEqual(['test.plantedTypo'])
  })

  // Dynamic bindings carry an expression, not a key literal: they must
  // not be flagged (the lookbehind excludes them from the scan), and
  // the same holds for the explicit v-bind spelling and for the
  // different `data-context-key` attribute.
  it('ignores expression-valued context-key bindings', () => {
    const dynamic = '<AppErrorAlert :error="e" :context-key="expr" />'
    expect(contextKeyLiteralsIn(dynamic)).toEqual([])
    expect(contextKeyLiteralsIn('<A v-bind:context-key="expr" />')).toEqual([])
    expect(contextKeyLiteralsIn('<A data-context-key="x" />')).toEqual([])
  })
})
