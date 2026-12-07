#!/usr/bin/env node
// The staged-release phase model (T-581, D-519, spec §14 REL-001): the
// owner ships a release's platforms one at a time, in the FIXED order
// Linux → Windows → macOS (the owner ruling of 2026-12-06 this module
// implements). One tag vX.Y.Z, one GitHub Release DRAFT that gains a
// platform's artifacts when its phase ships, and a latest.json that
// stays valid at every step with exactly the shipped platforms' keys.
//
// This module is the single source of the phase shape:
// - PHASE_ORDER — the order the release job enforces (a later phase's
//   artifacts may only join the draft on top of every earlier phase's);
// - each phase's CI runner legs — the build matrix for that phase's
//   run (the plan job reads them through the CLI below, so the
//   workflow YAML never restates the mapping);
// - each phase's artifact SLOTS — the slot names manifest.mjs's
//   ASSET_SLOTS patterns recognize (the deb/AppImage pair for Linux,
//   the NSIS setup for Windows, the two dmgs + the two renamed updater
//   archives for macOS). The phase model owns NO key names: the
//   slot→platform-key binding lives in ASSET_SLOTS alone, so the two
//   tables cannot drift apart.
//
// The slot-name coupling is pinned by the phase battery in
// manifest.test.mjs: every phase slot exists in ASSET_SLOTS, the three
// phases cover all 12 slots exactly once, and every key-bearing slot's
// -sig twin sits in the same phase.
//
// CLI, from the repo root:
//   node .github/scripts/release/phases.mjs --phase <linux|windows|macos> --matrix
// prints the phase's runner labels as a JSON array (consumed by the
// workflow's plan job output → `strategy.matrix.os` via fromJSON).
//
// Exit codes: 0 — the matrix printed; 2 — a usage error or an unknown
// phase (the message names the fixed order). The CLI judges nothing
// else: it is a lookup, and every real judgment lives in manifest.mjs.
//
// Tests: node --test .github/scripts/release/manifest.test.mjs (the
// phase battery lives there on purpose: ci.yml's lint job names that
// file explicitly, so a separate phases.test.mjs would never run in CI).
import { realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

/**
 * The fixed platform shipping order. The release job validates that a
 * run's accumulated artifact set is exactly a prefix of this list that
 * contains the run's own phase — a gap (macOS without Windows, Windows
 * without Linux) reddens the run.
 */
export const PHASE_ORDER = ['linux', 'windows', 'macos']

/**
 * Each phase: `runners` — the CI legs that build it (D-514's matrix,
 * split per phase; macOS ships both architectures together, so both
 * legs belong to one phase) — and `slots` — the ASSET_SLOTS names the
 * phase's artifacts fill. A phase's set is all-or-nothing: a partial
 * set is a refusal, never an implicit "phase half-shipped".
 */
export const PHASES = {
  linux: {
    runners: ['ubuntu-24.04'],
    slots: ['deb', 'deb-sig', 'appimage', 'appimage-sig'],
  },
  windows: {
    runners: ['windows-latest'],
    slots: ['windows-setup', 'windows-setup-sig'],
  },
  macos: {
    runners: ['macos-15', 'macos-15-intel'],
    slots: [
      'dmg-aarch64',
      'dmg-x64',
      'updater-aarch64',
      'updater-aarch64-sig',
      'updater-x64',
      'updater-x64-sig',
    ],
  },
}

/** Whether `phase` is one of the three known phase names. */
export function isKnownPhase(phase) {
  return Object.prototype.hasOwnProperty.call(PHASES, phase)
}

/** The phase a slot name belongs to, or undefined for an unknown name. */
export function phaseOfSlot(slot) {
  for (const phase of PHASE_ORDER) {
    if (PHASES[phase].slots.includes(slot)) return phase
  }
  return undefined
}

function main(argv) {
  if (argv.length !== 3 || argv[0] !== '--phase' || argv[2] !== '--matrix') {
    console.error('usage: phases.mjs --phase <linux|windows|macos> --matrix')
    return 2
  }
  const phase = argv[1]
  if (!isKnownPhase(phase)) {
    console.error(
      `release: unknown phase ${JSON.stringify(phase)} — the fixed order is ` +
        `${PHASE_ORDER.join(' -> ')}`,
    )
    return 2
  }
  console.log(JSON.stringify(PHASES[phase].runners))
  return 0
}

const isEntryPoint = (() => {
  try {
    return pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url
  } catch {
    return false
  }
})()

if (isEntryPoint) {
  process.exitCode = main(process.argv.slice(2))
}
