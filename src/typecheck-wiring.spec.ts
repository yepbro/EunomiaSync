// The typecheck wiring pin (T-715). The three typecheck legs live only
// in package.json's `scripts.typecheck` — `vue-tsc --noEmit && vue-tsc
// --noEmit -p tsconfig.e2e.json && vue-tsc --noEmit -p
// tsconfig.node.json`. The live tsconfig pins (src/tsconfig.spec.ts
// T-702, src/tsconfig-e2e.spec.ts T-676, src/tsconfig-node.spec.ts
// T-677) guard the CONFIGS, not the script that runs them, so a
// dropped leg — or the whole script — could go silent. That silence is
// the D-587 precedent: the chain "never compiled the node project" and
// nothing reddened. This pin holds the wiring itself against the
// shipped bytes:
//
// - all three legs are pinned literally, in order — the bare app leg
//   `vue-tsc --noEmit`, then `-p tsconfig.e2e.json`, then
//   `-p tsconfig.node.json` — joined by `&&`;
// - the ordered leg list is exact, not a membership check: each leg is
//   a gate, so dropping, replacing, reordering or adding a leg is a
//   conscious wiring edit that updates this pin.
//
// The oracle is a spec literal, not a mirror of the script: a mutation
// of any leg (or removal of the whole script) must redden this file
// (rule 4). The shipped manifest is read FROM ITS SOURCE with node:fs
// through the `new URL(relative, import.meta.url)` variable
// indirection — a literal URL would be statically rewritten by vite
// into an asset reference, and package.json is no asset (the
// version-pin.spec.ts house pattern). Placement at the src root is
// D-367's ruling: no src/ subdirectory owns the repo-root manifest,
// and vitest collects only `src/**/*.spec.ts`.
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
// the repo-root manifest is no asset (the version-pin.spec.ts pattern).
const readSource = (relative: string): string =>
  readFileSync(new URL(relative, import.meta.url), 'utf8')

// The spec literals of this pin — the three-leg wiring T-703 shipped,
// in its shipped order.
const TYPECHECK_LEGS = [
  'vue-tsc --noEmit',
  'vue-tsc --noEmit -p tsconfig.e2e.json',
  'vue-tsc --noEmit -p tsconfig.node.json',
] as const

/** Reads the typecheck script's legs in order, or throws naming the loss. */
const typecheckLegs = (root: Record<string, unknown>): string[] => {
  const scripts = root['scripts']
  if (typeof scripts !== 'object' || scripts === null || Array.isArray(scripts)) {
    throw new Error('package.json must carry a `scripts` object — the pin has nothing to read')
  }
  const script = (scripts as Record<string, unknown>)['typecheck']
  if (typeof script !== 'string' || script.trim() === '') {
    throw new Error(
      'package.json `scripts.typecheck` must be a non-empty string — the pin has nothing to read',
    )
  }
  return script.split('&&').map((leg) => leg.trim())
}

const packageJson: Record<string, unknown> = JSON.parse(readSource('../package.json'))
const shippedLegs = typecheckLegs(packageJson)

describe('the typecheck wiring pin: package.json scripts.typecheck (T-715)', () => {
  for (const [index, leg] of TYPECHECK_LEGS.entries()) {
    it(`leg ${index + 1} is the pinned literal: ${leg}`, () => {
      // Positional, not membership: the `&&` chain is evaluated left to
      // right, and a reorder, replacement or dropped leg changes the
      // leg at this position (missing legs read as undefined).
      const observed = shippedLegs[index]
      expect(
        observed,
        `package.json scripts.typecheck leg ${index + 1} drifted: expected '${leg}', observed '${observed ?? '<missing>'}' — the three-leg && chain must compile the app, e2e and node projects in order (T-703 wiring; D-587's silence precedent)`,
      ).toBe(leg)
    })
  }

  it('the chain carries exactly the three pinned legs', () => {
    // Exact length, not `>=`: an extra leg (or an empty trailing leg
    // left by a stray `&&`) changes the wiring and must redden this pin.
    expect(
      shippedLegs.length,
      `package.json scripts.typecheck must carry exactly ${TYPECHECK_LEGS.length} legs in the && chain, observed ${shippedLegs.length}: ${shippedLegs.join(' && ')}`,
    ).toBe(TYPECHECK_LEGS.length)
  })
})

// The reader's contract, exercised directly on degraded shapes (the
// tsconfig-node.spec.ts synthetic-input house style): a missing key, a
// non-object section or a non-string/empty script must throw naming
// the loss — a silent default here would keep the pin green over
// structurally rotted wiring.
describe("the pin's reader throws on degraded shapes", () => {
  it('typecheckLegs splits on && and trims each leg', () => {
    expect(
      typecheckLegs({
        scripts: { typecheck: '  vue-tsc --noEmit &&  vue-tsc --noEmit -p tsconfig.e2e.json  ' },
      }),
    ).toEqual(['vue-tsc --noEmit', 'vue-tsc --noEmit -p tsconfig.e2e.json'])
  })

  it('typecheckLegs throws on a missing, non-object or malformed script', () => {
    expect(() => typecheckLegs({})).toThrowError(/nothing to read/)
    expect(() => typecheckLegs({ scripts: null })).toThrowError(/nothing to read/)
    expect(() => typecheckLegs({ scripts: [] })).toThrowError(/nothing to read/)
    expect(() => typecheckLegs({ scripts: {} })).toThrowError(/nothing to read/)
    expect(() => typecheckLegs({ scripts: { typecheck: 7 } })).toThrowError(/nothing to read/)
    expect(() => typecheckLegs({ scripts: { typecheck: '   ' } })).toThrowError(/nothing to read/)
  })
})
