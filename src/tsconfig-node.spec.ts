// The node typecheck project pin (T-677). T-588's review (D-529) found
// playwright.config.ts sitting in NO tsconfig project — the "the
// compiler does not see it" class of the T-225 near-miss: the app
// project compiles src/** only and the e2e project (D-529) compiles
// e2e/** only. T-677 homes the config beside vite.config.ts in
// tsconfig.node.json (the node-project precedent). But an include entry
// needs a red oracle of its own: the compiler accepts a narrowed
// include that still resolves SOME input (the D-585 probe class — a
// narrowed include keeps the gate green while silently dropping files),
// and a total loss only trips tsc's own TS18003 by accident. This pin
// holds the include against the shipped bytes:
//
// - `include` still names BOTH entries — `vite.config.ts` and
//   `playwright.config.ts` — membership, not equality (the
//   tsconfig-e2e.spec.ts idiom): more entries may join the array
//   freely, neither entry may leave, and no narrower or re-spelled set
//   may quietly replace them;
// - nothing may quietly UN-COMPILE those entries: `exclude` and
//   `extends` stay absent — `exclude` filters the compiled list after
//   `include` and a partial exclude is invisible to the compiler
//   (round-1 review: one exclude entry left the include oracle green
//   while the project's file list dropped the config), and `extends`
//   inherits a base's `exclude`/`files` wherever this config omits
//   them (the D-585 record). `files` is deliberately not pinned: it
//   MERGES with `include` (D-585) — it can only add, never
//   un-compile;
//
// The typecheck chain wiring (package.json — whether and how the chain
// compiles this project) is pinned separately by
// src/typecheck-wiring.spec.ts (T-715); this pin's claim stays the
// config itself. Out of scope (the card's): the node project's
// compilerOptions, and both configs' contents.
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

// The spec literals of this pin — the T-677 ruling's spellings. New
// entries may join `include` freely; neither of these two may leave.
const NODE_INCLUDE_ENTRIES = ['vite.config.ts', 'playwright.config.ts'] as const

const nodeTsconfig: Record<string, unknown> = JSON.parse(readSource('../tsconfig.node.json'))

/** Reads an array of strings, or throws naming the field. */
const stringArray = (root: Record<string, unknown>, key: string): string[] => {
  const value = root[key]
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new Error(
      `tsconfig.node.json \`${key}\` must be an array of strings — the pin has nothing to read`,
    )
  }
  return value as string[]
}

describe('the node typecheck project pin: tsconfig.node.json (T-677)', () => {
  for (const entry of NODE_INCLUDE_ENTRIES) {
    it(`the include still names ${entry}`, () => {
      // Membership, not equality: entries may join the array freely;
      // dropping this entry — or narrowing the array to a re-spelled
      // subset — is the regression the compiler accepts (it compiles
      // whatever still resolves: with one entry removed the project
      // still compiles the survivor, so nothing chain-level reddens).
      const include = stringArray(nodeTsconfig, 'include')
      expect(
        include,
        `the include lost '${entry}' — a narrowed or re-spelled include keeps the compiler green while silently dropping the file`,
      ).toContain(entry)
    })
  }

  it('nothing may quietly un-compile the pinned entries: no exclude, no extends', () => {
    // The include literals guard the compiled list only while nothing
    // filters or re-sources it. `exclude` removes matches AFTER
    // `include`, and the compiler accepts the loss silently
    // (review-verified in round 1: `exclude:
    // ['playwright.config.ts']` left the include oracle green while
    // the project's file list dropped the config — `--listFiles`
    // showed only vite.config.ts, compile exit 0). `extends` is the
    // same vector wherever this config omits the key: a base config's
    // `exclude` is INHERITED (the D-585 record; the sibling pin
    // carries the same oracle for the e2e project). Neither key
    // exists in the shipped config; adding either reddens here with
    // the cue to extend this pin deliberately. `files` itself is
    // deliberately NOT pinned: it MERGES with `include` (D-585,
    // compiler-verified) — it can only add, never un-compile.
    for (const key of ['extends', 'exclude'] as const) {
      expect(
        nodeTsconfig,
        `tsconfig.node.json gained a \`${key}\` key — it can silently un-compile pinned entries beside the pinned include; extend this pin deliberately instead`,
      ).not.toHaveProperty(key)
    }
  })
})

// The reader's contract, exercised directly on degraded shapes (the
// eslint-config.spec.ts synthetic-input house style): a missing key, a
// non-array or non-string-array field must throw naming the loss — a
// silent default here would keep the pin green over a structurally
// rotted config.
describe("the pin's reader throws on degraded shapes", () => {
  it('stringArray throws on a missing, non-array or non-string field', () => {
    expect(() => stringArray({}, 'include')).toThrowError(/nothing to read/)
    expect(() => stringArray({ include: 'vite.config.ts' }, 'include')).toThrowError(
      /nothing to read/,
    )
    expect(() => stringArray({ include: ['vite.config.ts', 7] }, 'include')).toThrowError(
      /nothing to read/,
    )
  })
})
