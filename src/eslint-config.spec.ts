// The TEST-ONLY module gate pin (T-526). The D-450 gate — the
// eslint.config.js block `eunomia/test-only-modules` (T-510) — makes the
// TEST-ONLY policy mechanical: production code (src/** outside *.spec.ts
// and test setups) must not import the gate's modules. Until this pin the
// gate had no red oracle of its own: weakening the block or silently
// shrinking its module list was caught only by review (D-450's recorded
// posture proves the gate fires by mutation; nothing guarded the gate
// itself). This pin asserts the two structural facts the card assigns it:
// the config still declares the block, and its testOnlyModules list still
// names BOTH ruled modules (src/components/matrix/warn-filter.ts and
// src/mount-app.ts; the list stores basenames — the gate matches import
// specifiers on the basename, bare and .ts-suffixed). The dynamic-import
// half needs no separate pin: its selector is built from the same list
// constant (the T-510 review P2), and the .vue re-declaration
// (T-514/D-464) reuses the same constant, so a shrunk list reddens the
// source of both halves. The gate's rule SHAPE stays out of scope — the
// T-510/T-514 merges own it, and its oracle there is the mutation probe.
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

// The spec literals of this pin — the module basenames the D-450 ruling
// names. New TEST-ONLY modules may join the config's list freely (the
// gate's own extension instruction): the pin demands membership, not
// equality.
const RULED_TEST_ONLY_MODULES = ['mount-app', 'warn-filter']

/** Extracts the config's testOnlyModules entries, or throws naming the loss. */
const readTestOnlyModules = (source: string): string[] => {
  // Anchored to a line start: a commented-out declaration (`//
  // const testOnlyModules = [...]` kept "for reference") must not
  // shadow the live list — the review round proved an unanchored match
  // reads the stale comment and stays green over a shrunk live list.
  const declaration = source.match(/^const testOnlyModules = \[([^\]]*)\]/m)
  if (declaration === null) {
    throw new Error(
      'eslint.config.js carries no `const testOnlyModules = [...]` declaration — the pin has nothing to read',
    )
  }
  return [...declaration[1].matchAll(/'([^']+)'/g)].map((quoted) => quoted[1])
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

  it("the gate's testOnlyModules list still names both ruled modules", () => {
    const modules = readTestOnlyModules(configSource)
    for (const moduleName of RULED_TEST_ONLY_MODULES) {
      expect(modules, `the gate's list lost '${moduleName}'`).toContain(moduleName)
    }
  })
})
