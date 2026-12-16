// The e2e typecheck-project pin (T-676). The D-529 gate — `pnpm
// typecheck` compiling the Playwright suites as a second tsconfig
// project (`vue-tsc --noEmit -p tsconfig.e2e.json`) — was proven
// falsifiable the hard way: a planted type error flipped the chain from
// exit 0 to exit 2 (D-529). But the CONFIG itself had no red oracle of
// its own. A TOTAL glob loss is caught by accident — `tsc` itself fails
// the chain with TS18003 ("No inputs were found in config file";
// chain-verified: exit 2) — but the shapes the compiler ACCEPTS redden
// nothing: a narrowed or re-spelled `include` that still resolves some
// inputs (verified: `include: ['e2e/a11y-main.spec.ts']` compiles 1 of
// 20 files and the chain exits 0), an `exclude` entry removing part of
// the e2e tree, or a strictness flag flipped or dropped. This pin holds
// those invariants against the shipped bytes:
//
// - `include` still names the `e2e/**/*.ts` glob — membership, not
//   equality: more globs may join (the project compiles more), the e2e
//   glob may not leave, and no narrower or re-spelled set may quietly
//   replace it;
// - the strict block D-529 ruled — `strict`, `noUnusedLocals`,
//   `noUnusedParameters`, `noFallthroughCasesInSwitch` (the app
//   project's linting block) plus `noEmit` — carries the five flags
//   exactly `true` as written. `noEmit` is load-bearing beyond lint
//   posture: a bare `tsc -p tsconfig.e2e.json` without it would emit
//   `e2e/*.js` + `.d.ts` beside the specs, and Playwright's default
//   `testMatch` would collect the emitted copies as a second run of
//   every suite (D-529's review round 1). The five literals alone do
//   not pin strict MODE: sibling strict-family flags set false
//   alongside (`noImplicitAny: false` et al.) keep all five literals
//   true with zero diagnostics (probed, D-585 round 2); the
//   sibling-flags absence oracle below (T-702, completed to the
//   nine-key set by T-714) pins the eight strict-implied flags plus
//   the non-implied `alwaysStrict` ABSENT, closing that defeat
//   surface;
// - `exclude` stays absent — it filters the compiled list AFTER
//   `include` (verified on the installed compiler: excluding ONE spec
//   leaves 19 files and zero config errors, a chain-invisible loss), so
//   an exclude entry could un-compile e2e files while the include
//   literal above stays true. `extends` stays absent too: a base
//   config's `exclude` (and `files`) is INHERITED wherever the derived
//   config omits it — a base carrying `exclude` un-compiles e2e files
//   with the local JSON still oracle-clean (verified: a base exclude
//   compiles 19 of 20 files, zero config errors). (`files` itself, by
//   contrast, MERGES with `include` — verified: the glob plus
//   `files: ['package.json']` compiles 21 files — so it can only add,
//   never un-compile: no defeat vector, not pinned.)
//
// The oracles are spec literals — the D-529 ruling's spellings — not a
// mirror of the config: a mutation of either kind must redden this file
// (rule 4; demonstrated for both classes before the commit). Out of
// scope: the gate/chain itself (D-529, merged), the src tsconfig
// projects, and playwright.config.ts (its own card).
//
// The config is read FROM ITS SOURCE with node:fs (the version-pin /
// packaging-pins house pattern): the assertions see the shipped bytes,
// not a bundler-transformed import. It is parsed as plain JSON:
// tsconfig files may legally carry comments (JSONC), but this one is
// shipped comment-free — a comment added later reddens the pin with a
// loud load-time parse error (the SyntaxError names the JSON position,
// the failing spec file names itself), never a silent stale read.
//
// Placement at the src root is D-367's ruling: no src/ subdirectory
// owns the repo-root config, and vitest collects only
// src/**/*.spec.ts.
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

// The spec literals of this pin — the D-529 ruling's invariants. New
// globs may join `include` freely; these five flags may not flip.
const E2E_INCLUDE_GLOB = 'e2e/**/*.ts'
const STRICT_FLAGS = [
  'strict',
  'noUnusedLocals',
  'noUnusedParameters',
  'noFallthroughCasesInSwitch',
  'noEmit',
] as const

// The strict-family siblings (T-702, completed to the nine-key set by
// T-714): with `strict: true` pinned above, the eight strict-implied
// siblings set `false` weaken strict mode with zero diagnostics and
// set `true` are redundant; `alwaysStrict` is no longer strict-implied
// on the installed compiler (default `true`; explicit `false` disables
// `"use strict"` emission and is deprecated in 6.0→7.0). No explicit
// sibling may appear — the pin below holds all nine ABSENT.
const STRICT_FAMILY_SIBLINGS = [
  'noImplicitAny',
  'strictFunctionTypes',
  'strictBindCallApply',
  'strictPropertyInitialization',
  'noImplicitThis',
  'useUnknownInCatchVariables',
  'strictNullChecks',
  'strictBuiltinIteratorReturn',
  'alwaysStrict',
] as const

const e2eTsconfig: Record<string, unknown> = JSON.parse(readSource('../tsconfig.e2e.json'))

/** Reads a config section as a plain object, or throws naming it. */
const section = (root: Record<string, unknown>, key: string): Record<string, unknown> => {
  const value = root[key]
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(
      `tsconfig.e2e.json must carry a \`${key}\` object — the pin has nothing to read`,
    )
  }
  return value as Record<string, unknown>
}

/** Reads an array of strings, or throws naming the field. */
const stringArray = (root: Record<string, unknown>, key: string): string[] => {
  const value = root[key]
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new Error(
      `tsconfig.e2e.json \`${key}\` must be an array of strings — the pin has nothing to read`,
    )
  }
  return value as string[]
}

describe('the e2e typecheck project pin: tsconfig.e2e.json (T-676)', () => {
  it('the include still compiles the e2e tree: it names the e2e glob', () => {
    // Membership, not equality (the eslint-config.spec.ts idiom): globs
    // may join the array freely; dropping the e2e glob — or narrowing
    // the array to a re-spelled subset — is the regression the compiler
    // accepts (it compiles whatever still resolves: a narrowed include
    // leaves the chain green, chain-verified at exit 0 with 1 of 20
    // files). A TOTAL removal additionally trips tsc's own TS18003 —
    // this pin must redden on the shapes TS18003 cannot see.
    const include = stringArray(e2eTsconfig, 'include')
    expect(
      include,
      `the include lost '${E2E_INCLUDE_GLOB}' — a narrowed or re-spelled include keeps the gate green while silently dropping the e2e tree`,
    ).toContain(E2E_INCLUDE_GLOB)
  })

  it('the strict block still carries all five D-529 flags as true', () => {
    const compilerOptions = section(e2eTsconfig, 'compilerOptions')
    for (const flag of STRICT_FLAGS) {
      expect(
        compilerOptions[flag],
        `tsconfig.e2e.json lost \`${flag}: true\` from the D-529 strict block`,
      ).toBe(true)
    }
  })

  it('nothing may quietly re-source the compiled list: no extends, no exclude', () => {
    // The include literal guards the compiled list only while nothing
    // filters or re-sources it. `exclude` removes matches after
    // `include`, and the compiler accepts the loss silently (verified:
    // excluding ONE spec leaves 19 files and zero config errors —
    // nothing chain-level reddens; only a TOTAL exclude trips TS18003).
    // `extends` inherits a base's `exclude`/`files` wherever this config
    // omits them (verified: a base carrying exclude compiles 19 of 20
    // files, zero config errors — the local JSON stays oracle-clean
    // while the tree shrinks). Neither key exists in the shipped
    // config; adding either reddens here with the cue to extend this
    // pin deliberately.
    for (const key of ['extends', 'exclude'] as const) {
      expect(
        e2eTsconfig,
        `tsconfig.e2e.json gained a \`${key}\` key — it can silently un-compile e2e files beside the pinned include; extend this pin deliberately instead`,
      ).not.toHaveProperty(key)
    }
  })
})

// The strict-family sibling absence pin (T-702, completed to the
// nine-key set by T-714). D-585's round-2 record states the limit:
// strict MODE itself can be weakened beside the pinned five literals —
// `noImplicitAny: false` et al. keep them all true with zero
// diagnostics (probed at the time). This pin holds all nine siblings
// absent — the installed compiler's eight strict-implied flags
// (`noImplicitAny`, `strictFunctionTypes`, `strictBindCallApply`,
// `strictPropertyInitialization`, `noImplicitThis`,
// `useUnknownInCatchVariables`, `strictNullChecks`,
// `strictBuiltinIteratorReturn`) plus `alwaysStrict`, which is no
// longer strict-implied (default `true`; explicit `false` disables
// `"use strict"` emission and is deprecated in 6.0→7.0). Absence, not
// value (the D-585 oracle 3 idiom, the e2e sibling): an explicit sibling `false`
// defeats the pin's strict posture — the compiler accepts it and the
// gate stays green — and an explicit `true` is redundant. Any
// appearance reddens here with the cue to extend this pin deliberately.
describe('the strict-family sibling absence pin: tsconfig.e2e.json (T-702)', () => {
  it('no strict-family sibling flag may appear beside the pinned strict: true', () => {
    const compilerOptions = section(e2eTsconfig, 'compilerOptions')
    for (const flag of STRICT_FAMILY_SIBLINGS) {
      const rationale =
        flag === 'alwaysStrict'
          ? '`alwaysStrict` is no longer strict-implied on the installed compiler (it defaults `true`; explicit `false` disables "use strict" emission and is deprecated in 6.0→7.0; explicit `true` is redundant noise)'
          : 'with `strict: true` pinned, `false` silently weakens strict mode with zero diagnostics and `true` is redundant'
      expect(
        compilerOptions,
        `tsconfig.e2e.json gained a \`${flag}\` strict-family sibling — ${rationale}; extend this pin deliberately instead`,
      ).not.toHaveProperty(flag)
    }
  })
})

// The readers' contract, exercised directly on degraded shapes (the
// eslint-config.spec.ts synthetic-input house style): a missing key, a
// non-object section, a non-array or non-string-array field must throw
// naming the loss — a silent default here would keep the pin green over
// a structurally rotted config.
describe("the pin's readers throw on degraded shapes", () => {
  it('section throws on a missing, array or null section', () => {
    expect(() => section({}, 'compilerOptions')).toThrowError(/nothing to read/)
    expect(() => section({ compilerOptions: [] }, 'compilerOptions')).toThrowError(
      /nothing to read/,
    )
    expect(() => section({ compilerOptions: null }, 'compilerOptions')).toThrowError(
      /nothing to read/,
    )
  })

  it('stringArray throws on a missing, non-array or non-string field', () => {
    expect(() => stringArray({}, 'include')).toThrowError(/nothing to read/)
    expect(() => stringArray({ include: 'e2e/**/*.ts' }, 'include')).toThrowError(/nothing to read/)
    expect(() => stringArray({ include: ['e2e/**/*.ts', 7] }, 'include')).toThrowError(
      /nothing to read/,
    )
  })
})
