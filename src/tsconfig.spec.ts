// The app project pin: tsconfig.json (T-702). The strict-family
// sibling absence oracle of tsconfig-e2e.spec.ts (T-676's file), built
// from the D-585 round-2 record, applied to the app project's own
// config. The threat is the same shape the e2e pin states: `strict:
// true` (the linting block) can be silently weakened by a strict-family
// sibling set `false` alongside — the compiler accepts it with zero
// diagnostics, `vue-tsc` stays green, and no literal pin reddens. This
// pin holds two invariants against the shipped bytes:
//
// - `strict` carries EXACTLY `true` as written — the anchor every
//   sibling defeat presupposes;
// - the six strict-family siblings stay ABSENT from compilerOptions —
//   `noImplicitAny`, `strictFunctionTypes`, `strictBindCallApply`,
//   `strictPropertyInitialization`, `noImplicitThis`,
//   `useUnknownInCatchVariables` (absence, not value: a sibling
//   `false` weakens strict mode, a sibling `true` is redundant).
//
// The six keys are the card's scope — six of the strict umbrella's
// nine: `strictNullChecks`, `strictBuiltinIteratorReturn` and
// `alwaysStrict` complete the umbrella (the installed compiler's
// strict-implied flag set) and stay unpinned here — the reported
// residual, documented rather than silently covered.
//
// Out of scope (the card's): the rest of the linting block
// (`noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`
// — unpinned by THIS file, and unlike the e2e project's block unpinned
// by any sibling pin; no card scoped them), the include glob,
// `references`, and tsconfig.node.json (its own pin, T-677). The
// config itself is NOT modified — the pin protects it as shipped.
//
// Unlike tsconfig.e2e.json and tsconfig.node.json (both shipped
// comment-free and parsed as plain JSON), tsconfig.json ships WITH
// JSONC block comments (`/* Bundler mode */`, `/* Linting */`) — plain
// JSON.parse throws on the shipped bytes. The reader strips comments
// before parsing: string-aware (a comment marker inside a string
// literal is content), linear in the input (rule 6), throwing loudly
// on an unterminated block comment. Trailing commas are NOT stripped:
// legal JSONC, but not shipped — one added later reddens the pin with
// a loud parse error (the SyntaxError names the JSON position, the
// failing spec file names itself), never a silent stale read.
//
// Placement at the src root is D-367's ruling: no src/ subdirectory
// owns the repo-root config, and vitest collects only
// src/**/*.spec.ts. The file name completes the per-config family:
// tsconfig-e2e.spec.ts ↔ tsconfig.e2e.json (T-676),
// tsconfig-node.spec.ts ↔ tsconfig.node.json (T-677), and this file ↔
// tsconfig.json (T-702).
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

// The spec literals of this pin — the six strict-family siblings of
// the D-585 round-2 probe: each weakens strict mode when set `false`
// beside the pinned `strict: true`, or is redundant when set `true`.
const STRICT_FAMILY_SIBLINGS = [
  'noImplicitAny',
  'strictFunctionTypes',
  'strictBindCallApply',
  'strictPropertyInitialization',
  'noImplicitThis',
  'useUnknownInCatchVariables',
] as const

/**
 * Strips JSONC comments from a tsconfig's source text so JSON.parse
 * can read it. One linear pass (rule 6): string literals are tracked
 * (a comment marker inside quotes is content, escapes honored), block
 * comments collapse to one space (tokens stay separated), line
 * comments drop up to the newline (the newline itself is kept).
 * Throws naming the loss on an unterminated block comment — an
 * invalid document must fail loudly, not truncate silently.
 */
const stripJsoncComments = (source: string): string => {
  let out = ''
  let i = 0
  let inString = false
  while (i < source.length) {
    const char = source[i]
    if (inString) {
      out += char
      if (char === '\\' && i + 1 < source.length) {
        out += source[i + 1]
        i += 2
        continue
      }
      if (char === '"') inString = false
      i += 1
      continue
    }
    if (char === '"') {
      inString = true
      out += char
      i += 1
      continue
    }
    if (char === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2)
      if (end === -1) {
        throw new Error(
          'tsconfig.json carries an unterminated block comment — the pin refuses to read past it',
        )
      }
      out += ' '
      i = end + 2
      continue
    }
    if (char === '/' && source[i + 1] === '/') {
      const end = source.indexOf('\n', i + 2)
      if (end === -1) break
      i = end
      continue
    }
    out += char
    i += 1
  }
  return out
}

const appTsconfig: Record<string, unknown> = JSON.parse(
  stripJsoncComments(readSource('../tsconfig.json')),
)

/** Reads a config section as a plain object, or throws naming it. */
const section = (root: Record<string, unknown>, key: string): Record<string, unknown> => {
  const value = root[key]
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`tsconfig.json must carry a \`${key}\` object — the pin has nothing to read`)
  }
  return value as Record<string, unknown>
}

describe('the app project pin: tsconfig.json (T-702)', () => {
  it('strict mode is still on: strict carries exactly true', () => {
    // The anchor the sibling absence presupposes: every sibling
    // defeat weakens THIS flag. `strict: false` — or a re-spelling
    // that drops the literal — is the regression; the compiler and
    // the gate stay green over it, so this pin must redden.
    const compilerOptions = section(appTsconfig, 'compilerOptions')
    expect(
      compilerOptions['strict'],
      `tsconfig.json lost \`strict: true\` — the app project's strict mode is the baseline every strict-family sibling defeat presupposes`,
    ).toBe(true)
  })

  it('no strict-family sibling flag may appear beside the pinned strict: true', () => {
    // Absence, not value (the exclude/extends oracle style, the
    // D-585 oracle 3 idiom): a sibling `false` silently weakens
    // strict mode with zero diagnostics — the compiler accepts it
    // and the gate stays green — and a sibling `true` is redundant
    // with the pinned `strict`. Whichever appears, the pin must
    // redden with the deliberate-update cue, not silently keep
    // matching.
    const compilerOptions = section(appTsconfig, 'compilerOptions')
    for (const flag of STRICT_FAMILY_SIBLINGS) {
      expect(
        compilerOptions,
        `tsconfig.json gained a \`${flag}\` strict-family sibling — with \`strict: true\` pinned, \`false\` silently weakens strict mode with zero diagnostics and \`true\` is redundant; extend this pin deliberately instead`,
      ).not.toHaveProperty(flag)
    }
  })
})

// The readers' contract, exercised directly on degraded shapes (the
// eslint-config.spec.ts synthetic-input house style): a missing key, a
// non-object section, a comment marker inside a string, an
// unterminated comment must all behave as documented — a silent
// default here would keep the pin green over a structurally rotted
// config or a silently truncating reader.
describe("the pin's readers behave on degraded shapes", () => {
  it('section throws on a missing, array or null section', () => {
    expect(() => section({}, 'compilerOptions')).toThrowError(/nothing to read/)
    expect(() => section({ compilerOptions: [] }, 'compilerOptions')).toThrowError(
      /nothing to read/,
    )
    expect(() => section({ compilerOptions: null }, 'compilerOptions')).toThrowError(
      /nothing to read/,
    )
  })

  it('stripJsoncComments keeps comment markers inside strings', () => {
    // The string-awareness a naive regex strip would break: the
    // markers are content here — eating them would corrupt the value
    // (and the escaped quotes must not close the string early).
    expect(stripJsoncComments('{"a":"https://x/*y*/z"}')).toBe('{"a":"https://x/*y*/z"}')
    expect(stripJsoncComments('{"a":"say \\"/*not a comment*/\\""}')).toBe(
      '{"a":"say \\"/*not a comment*/\\""}',
    )
  })

  it('stripJsoncComments strips comments outside strings, keeping tokens apart', () => {
    expect(stripJsoncComments('{/* lint */"a":1}// trailing\n')).toBe('{ "a":1}\n')
  })

  it('stripJsoncComments throws on an unterminated block comment', () => {
    expect(() => stripJsoncComments('{"a":1} /* oops')).toThrowError(/unterminated block comment/)
  })
})
