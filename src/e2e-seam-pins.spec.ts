// The e2e seam-stub typing pin (T-769). T-745/D-672 typed the facade seam
// stubs in `e2e/*-seam.ts` with the bindings wire types and recorded a
// MANUAL grep oracle for the two invariants: each seam file carries the
// type-only `import type * as Bindings from '../src/bindings'`, and no
// bare `Promise.resolve({...})` literal remains (the untyped-stub shape
// that lets a wire rename pass typecheck and redden only at an e2e leg —
// the T-632/D-637 regression). Nothing in vitest scanned those files, so
// a future untyped stub or a dropped bindings import would stay green
// until a red e2e run. This pin mechanizes that oracle against the shipped
// bytes:
//
// - the scan is the `e2e/*-seam.ts` glob, with a non-vacuity floor: both
//   shipped seam files (`project-flow-seam.ts`, `sync-panel-seam.ts`)
//   MUST be found by the glob — renaming or deleting one reddens the
//   floor instead of silently shrinking the scan to nothing;
// - per seam file: the exact single-line type-only bindings import is
//   present (Playwright's transformer erases it, D-672, so it adds no
//   runtime coupling), and the `Promise.resolve({` needle is absent (a
//   bare resolve literal is the smell of an untyped stub);
// - a new `e2e/*-seam.ts` file joins the scan automatically.
//
// Honest boundary: files outside `e2e/*-seam.ts` — `e2e/s3-s6-helpers.ts`,
// `e2e/a11y.ts`, `e2e/*.spec.ts` — are NOT scanned; they are not the
// stub-seam class T-745/D-672 typed. A new seam file joins only by
// carrying the `-seam.ts` suffix. A future LEGAL `Promise.resolve({...})`
// literal in a seam file is a deliberate change: update this pin in the
// same change (annotate the answer with its bindings wire type or extend
// the pin's needle rule) — the red run is the cue, not a false positive.
//
// Sources are read FROM DISK with node:fs (the version-pin /
// packaging-pins / tsconfig-e2e.spec.ts house pattern) so the assertions
// see the shipped bytes, not a bundler-transformed import. Placement at
// the src root is D-367's ruling: no src/ subdirectory owns the e2e tree,
// and vitest collects only src/**/*.spec.ts.
//
// The oracles are spec literals — the D-672 spellings — not a mirror of
// the seam files: a mutation of either class must redden this file
// (rule 4; M1–M3 demonstrated in T-769). Out of scope: typing the stubs
// themselves (landed, D-672), src/bindings.ts, e2e runs, and any change
// to the seam files.
//
// @ts-expect-error node builtins are not part of the src tsconfig
// project (it declares no node types; adding them is a tsconfig change
// outside this task's file scope). At runtime vitest runs in Node, so
// the import resolves — once node types are added this directive
// becomes unused and typecheck FAILS until it is deleted (the cue to
// remove it).
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// The variable indirection is load-bearing: vite statically rewrites
// `new URL('<literal>', import.meta.url)` into an asset reference, and
// the e2e directory is no asset (the version-pin.spec.ts pattern).
const E2E_DIRECTORY = '../e2e'

const SEAM_SUFFIX = '-seam.ts'

// The non-vacuity floor: the two seam files that exist in the tree today.
// New seam files may join the glob freely; these two must never leave it.
const REQUIRED_SEAM_FILES = ['project-flow-seam.ts', 'sync-panel-seam.ts'] as const

// The spec literals of the pin — the D-672 typed-stub spelling and the
// bare-literal needle. One line each so a failure message can quote the
// exact form.
const BINDINGS_TYPE_IMPORT = "import type * as Bindings from '../src/bindings'"
const BARE_PROMISE_RESOLVE_NEEDLE = 'Promise.resolve({'

type SeamFile = {
  name: string
  source: string
}

/** Reads every `e2e/*-seam.ts` file's shipped bytes, sorted by name. */
const readSeamFiles = (): SeamFile[] => {
  const names: string[] = readdirSync(new URL(E2E_DIRECTORY, import.meta.url))
    .filter((name: string) => name.endsWith(SEAM_SUFFIX))
    .sort()
  return names.map((name: string): SeamFile => {
    // The variable indirection is load-bearing here too: a template
    // literal directly inside `new URL(...)` is statically rewritten
    // into an asset reference (the version-pin.spec.ts lesson).
    const relative = `${E2E_DIRECTORY}/${name}`
    return { name, source: readFileSync(new URL(relative, import.meta.url), 'utf8') }
  })
}

const seamFiles = readSeamFiles()
const seamNames = seamFiles.map(({ name }) => name)

describe('the e2e seam typing pin: e2e/*-seam.ts (T-769)', () => {
  it('the seam glob still finds both shipped seam files (non-vacuity floor)', () => {
    for (const required of REQUIRED_SEAM_FILES) {
      expect(
        seamNames,
        `the e2e/*-seam.ts scan lost 'e2e/${required}' — a renamed or deleted seam file drops out of the pin silently, leaving the per-file assertions vacuous`,
      ).toContain(required)
    }
  })

  for (const { name, source } of seamFiles) {
    it(`e2e/${name} imports the bindings wire types type-only`, () => {
      expect(
        source,
        `e2e/${name} lost \`${BINDINGS_TYPE_IMPORT}\` — its stubs would go untyped and a wire rename would redden only at an e2e leg (D-637, D-672)`,
      ).toContain(BINDINGS_TYPE_IMPORT)
    })

    it(`e2e/${name} carries no bare Promise.resolve({...}) literal`, () => {
      expect(
        source,
        `e2e/${name} contains \`${BARE_PROMISE_RESOLVE_NEEDLE}\` — a bare resolve literal is the untyped stub shape D-672 typed; annotate the answer with its bindings wire type or update this pin deliberately`,
      ).not.toContain(BARE_PROMISE_RESOLVE_NEEDLE)
    })
  }
})
