// Test support for the matrix specs' warning filters (D-425, D-432).
// TEST-ONLY: nothing under src/** outside the *.spec.ts files and the
// test setups may import this module — mechanically enforced by the
// eslint.config.js TEST-ONLY gate: a static import declaration or a
// dynamic `import()` of this module fails `pnpm lint` (D-450) instead
// of passing silently. The matrix components deliberately support bare
// mounts (the DEV showcases), and the stores' injection pins throw on
// purpose — the mounts behind those postures warn, and each spec
// silences exactly its own designed warning classes with an
// `AppConfig['warnHandler']`. Eleven per-site handler definitions
// across eight specs (twelve instances after the wiring filters
// split) repeated the same swallow-and-re-emit mechanic (swallow only
// the allowed classes, re-emit every other diagnostic loudly) behind
// per-site causes and allowlists; this factory owns the mechanic ONCE.
//
// The contract (the D-425 pose, restated as the factory's terms):
// the caller's allowlist entries are the exact warning-message
// substrings to swallow — nothing else. Every other `[Vue warn]`
// re-emits through console.warn with the same `msg\ntrace` shape the
// per-site handlers used, so an unfamiliar warning stays loud and
// fails the volume oracle (the matrix suite must print 0 `[Vue warn]`
// lines under `--reporter=default`; the full suite exactly the one
// pre-existing useDialogs.spec by-product). Each instance still
// documents its own cause at its own site — this factory never
// generalizes causes or allowlists.
import type { AppConfig } from 'vue'

/** The bare-mount/pin warn filter: swallows only the `allowed`
 *  message substrings, re-emits every other diagnostic loudly. The
 *  factory always returns a handler — `AppConfig['warnHandler']` is
 *  an optional property, so its bare indexed type would admit
 *  `undefined` and misdescribe this contract (the round-1 P3-1). */
export function createMatrixWarnFilter(
  allowed: readonly string[],
): NonNullable<AppConfig['warnHandler']> {
  return (msg, _instance, trace) => {
    if (allowed.some((candidate) => msg.includes(candidate))) return
    console.warn(`[Vue warn]: ${msg}\n${trace}`)
  }
}
