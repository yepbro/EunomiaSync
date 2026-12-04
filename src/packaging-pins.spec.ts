// The packaging pins (T-232). Spec §14 fixes the distribution formats
// — macOS .dmg/.app for arm64 and x64, Linux .deb and .AppImage with a
// webkit2gtk-4.1 dependency, installers unsigned (P1) — and those facts
// live in `src-tauri/tauri.conf.json`, a file every editor of the app
// touches. Each pin below holds one of those facts against silent
// regression, with the source named in the failure message so a red run
// says WHY, not just "mismatch".
//
// The oracles are the spec's own statements, not mirrors of the config:
// §14's package table (formats, the webkit dependency, the unsigned
// P1), NFR-001's macOS 12.3 floor (D-207), and the Tauri bundler's
// verified behavior — the shipped deb's `Depends:` line is the
// concatenation of this config field with the CLI's unconditional
// Linux defaults `libwebkit2gtk-4.1-0` and `libgtk-3-0` (tauri-cli
// 2.12.5 interface/rust.rs: the config list is extended, never
// replaced, and never deduplicated — observed in the locally built
// control file). The runtime binary package spelling
// `libwebkit2gtk-4.1-0` is verified published for both supported
// Ubuntu series (Launchpad: noble, resolute).
//
// Both manifests are read from disk with node:fs so the assertions see
// the shipped bytes, not a bundler-transformed import (the
// version-pin.spec.ts house pattern); the placement at the src root is
// D-367's ruling.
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
// the config is no asset (the version-pin.spec.ts lesson).
const readSource = (relative: string): string =>
  readFileSync(new URL(relative, import.meta.url), 'utf8')

const tauriConfig: Record<string, unknown> = JSON.parse(readSource('../src-tauri/tauri.conf.json'))

/** Reads a config section as a plain object, or throws naming it. */
const section = (root: Record<string, unknown>, key: string): Record<string, unknown> => {
  const value = root[key]
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(
      `src-tauri/tauri.conf.json must carry a \`${key}\` object — the pin has nothing to read`,
    )
  }
  return value as Record<string, unknown>
}

const bundle = section(tauriConfig, 'bundle')
const linux = section(bundle, 'linux')
const deb = section(linux, 'deb')
const macos = section(bundle, 'macOS')
// The Windows bundle section is deliberately absent in the shipped
// config (no Windows formats are wired yet); the unsigned-posture test
// below asserts absence of its signing keys, so it reads the section
// with an empty-object fallback instead of the throwing `section()`.
const windows = (bundle['windows'] ?? {}) as Record<string, unknown>

/** Reads an array of strings, or throws naming the field. */
const stringArray = (root: Record<string, unknown>, key: string): string[] => {
  const value = root[key]
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new Error(
      `\`${key}\` must be an array of strings — "all" or an object here bypasses the pin (spec §14 wants an explicit format list)`,
    )
  }
  return value as string[]
}

describe('the packaging pins: src-tauri/tauri.conf.json bundle section (T-232)', () => {
  it('bundles exactly the three §14 formats: dmg, deb, appimage', () => {
    // Sorted compare: a reorder is not a behavior change (the bundler
    // filters the list by host), but adding or dropping a format is.
    expect(
      [...stringArray(bundle, 'targets')].sort(),
      'the bundle target list must be exactly dmg, deb and appimage (spec §14: .rpm is optional, the Windows installer is a separate card) — an "all" here would build the optional rpm and Windows formats outside their cards',
    ).toEqual(['appimage', 'deb', 'dmg'])
  })

  it('the deb depends on the webkit2gtk-4.1 runtime package', () => {
    expect(
      stringArray(deb, 'depends'),
      "the repo-owned half of spec §14's webkit dependency: the CLI injects libwebkit2gtk-4.1-0 and libgtk-3-0 into every Linux deb (tauri-cli 2.12.5 interface/rust.rs, verified in the built control file), but that default is the CLI's to change — this line keeps the dependency stated in OUR tree, independent of the bundler version (the observed cost: one duplicate entry in the control file)",
    ).toEqual(['libwebkit2gtk-4.1-0'])
  })

  it('the macOS packages declare the 12.3 floor', () => {
    expect(
      macos['minimumSystemVersion'],
      "the bundler default is 10.13, which would lie about NFR-001's floor (macOS 12.3, D-207: the native <dialog> needs Safari 15.4) in LSMinimumSystemVersion",
    ).toBe('12.3')
  })

  it('the installers stay unsigned (P1) and the updater signing seam stays T-234', () => {
    // §14 P1: installers are not signed for now. Each key below is the
    // seam its platform's signing would enter through; its absence is
    // the P1 posture, and wiring any of them is a conscious decision
    // that must pass this pin.
    expect(
      macos['signingIdentity'],
      'bundle.macOS.signingIdentity must stay unset: §14 keeps the dmg unsigned/notarized-free (P1) until a signing task edits this pin',
    ).toBeUndefined()
    expect(
      windows['certificateThumbprint'],
      'bundle.windows.certificateThumbprint must stay unset: §14 keeps installers unsigned (P1)',
    ).toBeUndefined()
    expect(
      windows['signCommand'],
      'bundle.windows.signCommand must stay unset: §14 keeps installers unsigned (P1)',
    ).toBeUndefined()
    // bundle.createUpdaterArtifacts gates the CLI's update-artifact
    // signing (tauri-cli bundle.rs), which requires the
    // TAURI_SIGNING_PRIVATE_KEY secret — D-484 assigned that seam to
    // T-234's release workflow. The config default is false; a flip
    // here would redden every package leg that lacks the secret.
    const updaterArtifacts = bundle['createUpdaterArtifacts']
    expect(
      updaterArtifacts ?? false,
      'bundle.createUpdaterArtifacts must stay unset/false until the release workflow (T-234, D-484) wires the signing secret — flipping it here breaks bundling legs that have no TAURI_SIGNING_PRIVATE_KEY',
    ).toBe(false)
  })
})
