// The version-consistency pin (T-416). The product version is stated
// twice — package.json and src-tauri/tauri.conf.json — and the link
// between them is manual, so a drift stays invisible until a release
// reads the wrong one. (The number has a third statement, the Cargo
// workspace manifest's `version`; its tauri.conf.json edge is already
// pinned by the Rust suite — commands.rs's
// the_crate_version_matches_the_bundled_app_config — so this pin
// covers the remaining edge.) The acceptance criterion lives here:
// the two shipped manifests carry the SAME version string, and a red
// run names both forms.
//
// The oracle is the equality requirement itself — neither manifest
// "mirrors" the other: both files are asserted as shipped, read from
// disk with node:fs so the assertion sees the shipped bytes, not a
// bundler-transformed import (the theme.spec.ts house pattern). A
// drift in EITHER file fails.
//
// Each side's version must be a non-empty string before the equality
// is asserted: without that guard both manifests losing the field
// would pin green on `undefined === undefined` — a gate that silently
// stopped matching (the no-raw-ui-text.spec.ts lesson). The placement
// at the src root is D-367's ruling: no src/ subdirectory owns the
// repo manifests and vitest collects only src/**/*.spec.ts.
//
// The non-goal stays a non-goal: the version source is not unified —
// the tauri.conf.json "../package.json" referral is the owner's
// separate decision; this pin watches the duplication as it is.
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
// the repo-root manifests are no assets (the MatrixGrid.spec.ts
// readSource pattern passes a variable for the same reason).
const readSource = (relative: string): string =>
  readFileSync(new URL(relative, import.meta.url), 'utf8')

/** Reads one manifest's `version` as a non-empty string, or throws naming the manifest. */
const readVersion = (relative: string): string => {
  // The display name is derived from the path — one literal, not two
  // that can drift apart and make a failure message name the wrong
  // manifest.
  const manifest = relative.replace(/^\.\.\//, '')
  const parsed: unknown = JSON.parse(readSource(relative))
  if (typeof parsed !== 'object' || parsed === null || !('version' in parsed)) {
    throw new Error(`${manifest} carries no version field — the pin has nothing to compare`)
  }
  const { version } = parsed as { version: unknown }
  if (typeof version !== 'string' || version === '') {
    throw new Error(
      `${manifest}'s version is not a non-empty string — the pin has nothing to compare`,
    )
  }
  return version
}

const packageVersion = readVersion('../package.json')
const tauriVersion = readVersion('../src-tauri/tauri.conf.json')

describe('the version pin: package.json ↔ src-tauri/tauri.conf.json (T-416)', () => {
  it('both manifests state the same product version', () => {
    expect(
      tauriVersion,
      `version drift: package.json says ${packageVersion}, src-tauri/tauri.conf.json says ${tauriVersion} — align the two manifests`,
    ).toBe(packageVersion)
  })
})
