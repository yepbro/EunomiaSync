// The TEST-ONLY module gate pin (T-526). The D-450 gate — the
// eslint.config.js block `eunomia/test-only-modules` (T-510) — makes the
// TEST-ONLY policy mechanical: production code (src/** outside *.spec.ts
// and test setups) must not import the gate's modules. Until this pin the
// gate had no red oracle of its own: weakening the block or silently
// shrinking its module list was caught only by review (D-450's recorded
// posture proves the gate fires by mutation; nothing guarded the gate
// itself). This pin asserts the two structural facts the card assigns it:
// the config still declares the block, and its testOnlyModules list still
// names EVERY ruled module — the four TEST-ONLY modules of the tree:
// src/components/matrix/warn-filter.ts, src/mount-app.ts (T-510/D-450),
// src/test/rust-source.ts and src/test/vue-warn-gate.ts (T-751; the list
// stores basenames — the gate matches import specifiers on the
// basename, bare and .ts-suffixed). The dynamic-import half needs no
// separate pin: its selector is built from the same list constant (the
// T-510 review P2), and the .vue re-declaration (T-514/D-464) reuses
// the same constant, so a shrunk list reddens the source of both
// halves. The gate's rule SHAPE stays out of scope — the T-510/T-514
// merges own it, and its oracle there is the mutation probe.
//
// The oracle reads the config FROM ITS SOURCE (the version-pin.spec.ts
// house pattern): node:fs bytes, not a bundler-transformed import, and no
// copy of the list here — a copied list would assert its own duplicate
// and stay green while the gate rots. The expected basenames below are
// spec literals: the falsifiable claims a mutation must redden (rule 4).
//
// Placement at the src root is D-367's ruling: no src/ subdirectory owns
// the repo-root config, and vitest collects only src/**/*.spec.ts.
//
// The file's second pin (T-543) covers the D-464 gate's config block:
// `eunomia/vue-void-discard` (the .vue fire-and-forget gate, T-514)
// had no spec pin either — weakening its name or scope was caught only
// by review. The pin asserts the block's structural facts: the name
// property line exists, and the scope still names BOTH ruled
// spellings — `files` 'src/**/*.vue' (the production .vue gate) and
// `ignores` 'src/dev/**' (the DEV-gated showcase exclusion,
// D-435's recorded exclusion). Membership, not equality: patterns may
// join either array freely. The gate's rule SHAPE — the selectors —
// stays out of scope: the recorded mutation probe remains its oracle
// (D-450's posture, T-510/T-514).
//
// @ts-expect-error node builtins are not part of the src tsconfig
// project (it declares no node types; adding them is a tsconfig change
// outside this task's file scope). At runtime vitest runs in Node, so
// the import resolves — once node types are added this directive
// becomes unused and typecheck FAILS until it is deleted (the cue to
// remove it).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// The variable indirection is load-bearing: vite statically rewrites
// `new URL('<literal>', import.meta.url)` into an asset reference, and
// the repo-root config is no asset (the version-pin.spec.ts pattern).
const readSource = (relative: string): string =>
  readFileSync(new URL(relative, import.meta.url), 'utf8')

const GATE_BLOCK_NAME = 'eunomia/test-only-modules'

// The spec literals of this pin — the module basenames of the tree's
// TEST-ONLY modules (the D-450 ruling's pair plus the two src/test/
// helpers T-751 added). New TEST-ONLY modules may join the config's
// list freely (the gate's own extension instruction): the pin demands
// membership, not equality.
const RULED_TEST_ONLY_MODULES = ['mount-app', 'rust-source', 'vue-warn-gate', 'warn-filter']

/** The ruled module basenames absent from a config list, in rule order. */
const missingRuledModules = (modules: readonly string[]): string[] =>
  RULED_TEST_ONLY_MODULES.filter((moduleName) => !modules.includes(moduleName))

/** Extracts the config's testOnlyModules entries, or throws naming the loss. */
const readTestOnlyModules = (source: string): string[] => {
  // The D-477 comment awareness (T-548): comments are stripped
  // (literal-aware, see stripBlockComments below) BEFORE the matching
  // — the declaration anchor below runs on comment-free text.
  // Anchored to a line start: a commented-out declaration (`//
  // const testOnlyModules = [...]` kept "for reference") must not
  // shadow the live list — the T-526 review round proved an unanchored
  // match reads the stale comment and stays green over a shrunk live
  // list. A `/* … */`-shadowed declaration cannot match either: the
  // strip spaces out `//`- and `/* … */`-commented lines alike, while
  // quoted marker sequences survive it untouched (the shadow test
  // below pins the /* */ half; the quoted-marker half is pinned
  // through the shared strip by the readBlockScope tests below).
  const live = stripBlockComments(source)
  const declaration = live.match(/^const testOnlyModules = \[([^\]]*)\]/m)
  if (declaration === null) {
    throw new Error(
      'eslint.config.js carries no `const testOnlyModules = [...]` declaration — the pin has nothing to read',
    )
  }
  return [...declaration[1].matchAll(/'([^']+)'/g)].map((quoted) => quoted[1])
}

const VOID_DISCARD_BLOCK_NAME = 'eunomia/vue-void-discard'

// The spec literals of the vue-void-discard scope pin — the D-464
// ruling's scope spellings. New patterns may join either array freely:
// the pin demands membership, not equality.
const VOID_DISCARD_SCOPE: Record<'files' | 'ignores', string[]> = {
  files: ['src/**/*.vue'],
  ignores: ['src/dev/**'],
}

/**
 * Replaces every comment byte (markers included) with a space,
 * preserving length and newlines. The D-477 reading (i): a
 * code/string/comment state machine — quoted comment-marker sequences
 * are inert, so the pinned scope literals (they carry comment-marker
 * pairs inside quotes) survive intact.
 */
const stripBlockComments = (source: string): string => {
  // Stated limits: regex literals are not modeled (the config source
  // carries none); a template literal is one opaque string state —
  // its `${…}` interpolation expressions are not parsed, so a
  // backtick inside one would close the template early (the config's
  // interpolations carry none). An unterminated block comment spaces
  // out the rest of the input — a loud miss, never a stale read.
  // Quoted marker sequences are inert: 'src/**/*.vue' carries both
  // the open and the close pair inside quotes and must survive
  // untouched.
  const out: string[] = []
  let state: 'code' | "'" | '"' | '`' | 'line' | 'block' = 'code'
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i]
    const next = i + 1 < source.length ? source[i + 1] : ''
    if (state === 'code') {
      if (char === '/' && next === '/') {
        state = 'line'
        out.push('  ')
        i += 1
      } else if (char === '/' && next === '*') {
        state = 'block'
        out.push('  ')
        i += 1
      } else {
        if (char === "'" || char === '"' || char === '`') state = char
        out.push(char)
      }
    } else if (state === 'line') {
      // A line comment runs to the newline; the newline passes
      // through so line anchors keep working.
      if (char === '\n') {
        state = 'code'
        out.push(char)
      } else {
        out.push(' ')
      }
    } else if (state === 'block') {
      if (char === '*' && next === '/') {
        state = 'code'
        out.push('  ')
        i += 1
      } else {
        out.push(char === '\n' ? '\n' : ' ')
      }
    } else {
      // A string state: bytes pass through verbatim; a backslash
      // escapes the next character (an escaped quote cannot close).
      out.push(char)
      if (char === '\\') {
        out.push(next)
        i += 1
      } else if (char === state) {
        state = 'code'
      }
    }
  }
  return out.join('')
}

/** Extracts the block's files/ignores entries, or throws naming the loss. */
const readBlockScope = (
  source: string,
  blockName: string,
): { files: string[]; ignores: string[] } => {
  // The D-477 comment awareness: comments are stripped (literal-aware,
  // see stripBlockComments) BEFORE any matching — the name anchor, the
  // block's closing-brace bound and the array anchors below all run on
  // comment-free text.
  const live = stripBlockComments(source)
  const nameLine = live.match(new RegExp(`^\\s*name: '${blockName}',?$`, 'm'))
  if (nameLine === null) {
    throw new Error(
      `eslint.config.js carries no \`name: '${blockName}'\` property line — the pin has nothing to read`,
    )
  }
  const afterName = live.slice((nameLine.index ?? 0) + nameLine[0].length)
  // The slice is bounded at THIS block's closing brace — the first
  // two-space-indented `}` line, where flat-config block elements of
  // the top-level array close. A next-`name:` bound would NOT isolate
  // the block: the i18n block below declares its `files: ['**/*.vue']`
  // BEFORE its own `name:` line, so that foreign array falls inside a
  // name-bounded slice and answers for a lost `files:` line (the
  // review round reproduced the leak). Anchored to line starts (the
  // T-526 review P3-1 lesson): the array must be a line-start
  // property — a `files:`/`ignores:` mention inside a longer line
  // cannot answer for the block's own array. Shadowed array lines
  // cannot match either: the strip above spaces out `//`- and
  // `/* … */`-commented lines alike, so a commented-out "kept for
  // reference" array line — line-shape-identical to the live one
  // (D-473's former recorded limit) — is gone before this anchor
  // runs, while quoted marker sequences survive it untouched (the
  // synthetic-source tests below pin both halves).
  const blockEnd = afterName.match(/^ {2}\},?$/m)
  const block =
    blockEnd === null ? afterName : afterName.slice(0, blockEnd.index ?? afterName.length)
  const readArray = (key: 'files' | 'ignores'): string[] => {
    const array = block.match(new RegExp(`^\\s*${key}: \\[([^\\]]*)\\]`, 'm'))
    if (array === null) {
      throw new Error(
        `the ${blockName} block carries no line-start \`${key}: [...]\` array — the pin has nothing to read`,
      )
    }
    return [...array[1].matchAll(/'([^']+)'/g)].map((quoted) => quoted[1])
  }
  return { files: readArray('files'), ignores: readArray('ignores') }
}

const configSource = readSource('../eslint.config.js')

describe(`the TEST-ONLY gate pin: eslint.config.js ${GATE_BLOCK_NAME} (T-526)`, () => {
  it('the config still declares the test-only-modules block', () => {
    // Matched as a property line, not any stray mention. A structural
    // pin, not the enforcement switch: `name` labels the block for
    // ESLint's inspector and messages — removing it does not disable
    // the rules (probe-verified in the review round), so this assert
    // guards the block's addressable identity, the card's artifact (a).
    expect(configSource).toMatch(new RegExp(`^\\s*name: '${GATE_BLOCK_NAME}',?$`, 'm'))
  })

  it("the gate's testOnlyModules list still names every ruled module", () => {
    const modules = readTestOnlyModules(configSource)
    const missing = missingRuledModules(modules)
    expect(missing, `the gate's list lost ruled modules: ${missing.join(', ')}`).toEqual([])
  })
})

describe(`the vue-void-discard gate pin: eslint.config.js ${VOID_DISCARD_BLOCK_NAME} (T-543)`, () => {
  it('the config still declares the vue-void-discard block', () => {
    // Matched as a property line, not any stray mention — the same
    // structural idiom as the TEST-ONLY pin above.
    expect(configSource).toMatch(new RegExp(`^\\s*name: '${VOID_DISCARD_BLOCK_NAME}',?$`, 'm'))
  })

  it("the block's scope still names the production .vue gate and the dev-tree exclusion", () => {
    const scope = readBlockScope(configSource, VOID_DISCARD_BLOCK_NAME)
    for (const key of ['files', 'ignores'] as const) {
      for (const pattern of VOID_DISCARD_SCOPE[key]) {
        expect(
          scope[key],
          `the ${VOID_DISCARD_BLOCK_NAME} block's ${key} lost '${pattern}'`,
        ).toContain(pattern)
      }
    }
  })
})

describe(`the scope reader's comment awareness: readBlockScope (T-547)`, () => {
  // Synthetic blocks exercise the reading machinery on the shapes the
  // live config does not carry yet — the adversarial inputs the pin
  // must survive. readBlockScope is module-local, so the tests call it
  // directly: the observable contract is the returned scope arrays.
  it('reads the live array, not a /* */-shadowed stale one', () => {
    // The shadow shape the line-start anchor cannot defeat (D-473's
    // recorded limit): the stale array lines sit INSIDE a multi-line
    // block comment — the "kept for reference" shape — and are
    // line-shape-identical to the live ones. The pin must read the
    // live arrays only; reading a shadow as alive is the false green
    // over a weakened gate this test exists to catch.
    const source = [
      'const config = [',
      '  {',
      "    name: 'synthetic/shadow',",
      '    /*',
      "    files: ['src/stale/**'],",
      "    ignores: ['src/stale-ign/**'],",
      '    */',
      "    files: ['src/live/**'],",
      "    ignores: ['src/dev/**'],",
      '  },',
      ']',
    ].join('\n')
    const scope = readBlockScope(source, 'synthetic/shadow')
    expect(scope.files, 'a /* */-shadowed array line was read as alive').not.toContain(
      'src/stale/**',
    )
    expect(scope.files, 'the live array line was not read').toContain('src/live/**')
    expect(scope.ignores, 'a /* */-shadowed ignores line was read as alive').not.toContain(
      'src/stale-ign/**',
    )
    expect(scope.ignores, 'the live ignores line was not read').toContain('src/dev/**')
  })

  it('reads literals carrying /* */ sequences inside quotes intact', () => {
    // The pinned spellings themselves contain the comment-open/close
    // pairs inside quotes ('src/**/*.vue' carries both; 'src/dev/**'
    // carries the open pair) — the comment strip must be
    // literal-aware: a strip without string awareness corrupts the
    // literal ('src    *.vue' under a length-preserving strip,
    // 'src*.vue' under a deleting one) and reddens this test.
    const source = [
      'const config = [',
      '  {',
      "    name: 'synthetic/literals',",
      "    files: ['src/**/*.vue'],",
      "    ignores: ['src/dev/**'],",
      '  },',
      ']',
    ].join('\n')
    const scope = readBlockScope(source, 'synthetic/literals')
    expect(scope.files, 'a quoted /* */ sequence corrupted the files literal').toContain(
      'src/**/*.vue',
    )
    expect(scope.ignores, 'a quoted /* */ sequence corrupted the ignores literal').toContain(
      'src/dev/**',
    )
  })

  it('keeps an escaped quote from closing a string literal early', () => {
    // The escape oracle (round-1 review P3): the string state must
    // honor backslash escapes. Without the escape branch the literal
    // below closes at the escaped quote, the tail of the line turns
    // into code, its /* pair opens a phantom block comment and blanks
    // every line after it — the live arrays vanish and this test
    // reddens (the helper throws naming the lost files anchor).
    const source = [
      'const config = [',
      '  {',
      "    name: 'synthetic/escape',",
      "    note: 'it\\'s not /* a comment',",
      "    files: ['src/live/**'],",
      "    ignores: ['src/dev/**'],",
      '  },',
      ']',
    ].join('\n')
    const scope = readBlockScope(source, 'synthetic/escape')
    expect(scope.files, 'an escaped quote blanked the live arrays').toContain('src/live/**')
    expect(scope.ignores, 'an escaped quote blanked the live arrays').toContain('src/dev/**')
  })
})

describe(`the TEST-ONLY list reader's comment awareness: readTestOnlyModules (T-548)`, () => {
  // Synthetic sources exercise the reading machinery on the shapes the
  // live config does not carry yet — the adversarial inputs the pin
  // must survive. readTestOnlyModules is module-local, so the test
  // calls it directly: the observable contract is the returned list.
  it('reads the live declaration, not a /* */-shadowed stale one', () => {
    // The shadow shape the line-start anchor cannot defeat (the
    // D-477 out-of-scope note): the stale declaration sits INSIDE a
    // multi-line block comment — the "kept for reference" shape — and
    // is line-shape-identical to the live one (a top-level declaration
    // commented out wholesale stays at column 0). The reader must read
    // the live list only; reading a shadow as alive is the false green
    // over a shrunk gate this test exists to catch.
    const source = [
      '/*',
      "const testOnlyModules = ['stale-module']",
      '*/',
      "const testOnlyModules = ['mount-app', 'rust-source', 'vue-warn-gate', 'warn-filter']",
    ].join('\n')
    const modules = readTestOnlyModules(source)
    expect(modules, 'a /* */-shadowed declaration was read as alive').not.toContain('stale-module')
    expect(modules, 'the live declaration was not read').toContain('mount-app')
    expect(modules, 'the live declaration was not read').toContain('rust-source')
    expect(modules, 'the live declaration was not read').toContain('vue-warn-gate')
    expect(modules, 'the live declaration was not read').toContain('warn-filter')
  })

  it('flags a synthetic list that lost a ruled module', () => {
    // The membership oracle must redden when a ruled name vanishes from
    // the list, as the live mutation does: a synthetic list lacking
    // vue-warn-gate is reported as missing it.
    const source = "const testOnlyModules = ['mount-app', 'rust-source', 'warn-filter']"
    expect(
      missingRuledModules(readTestOnlyModules(source)),
      'a list missing vue-warn-gate was not flagged',
    ).toEqual(['vue-warn-gate'])
  })
})
