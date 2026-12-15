// The 0-[Vue warn] commit gate (T-501, D-433): the file's run fails on
// any [Vue warn] line no per-site filter has swallowed.
//
// TEST-ONLY: this module is the vitest setup file (vite.config.ts:31);
// nothing under src/** outside the *.spec.ts files and the test setups
// may import it — mechanically enforced by the eslint.config.js
// TEST-ONLY gate: a static import declaration or a dynamic `import()`
// of this module fails `pnpm lint` (D-450, T-751) instead of passing
// silently.
//
// Why the interception point is the worker's console.warn, per the
// D-433 verification against the installed sources (vitest 4.1.12,
// @vue/runtime-core 3.5.45):
//
// - `onConsoleLog` cannot carry this gate: it has exactly one call
//   site in the vitest dist — DefaultReporter.shouldLog
//   (node_modules/vitest/dist/chunks/index.UpGiHP7g.js:2430-2433) —
//   and the agent reporter's `silent: "passed-only"` early return
//   sits above it (:2429). Under MinimalReporter (std-env `isAgent`
//   selects the "agent" reporter, chunks/coverage.DM_a_rWm.js:455;
//   the reporter definition at index.UpGiHP7g.js:3867-3871) the hook
//   never fires for a passed test's logs, so a hook-built gate is
//   green on any warning in the agent environment while CI's
//   DefaultReporter sees everything — the exact split D-425 recorded.
// - The Vue warnHandler cannot carry this gate either: `warn$1` reads
//   it only when a current instance exists
//   (@vue/runtime-core/dist/runtime-core.esm-bundler.js:24) and
//   instance-less warnings — `inject()` outside setup, the very class
//   this gate exists for — fall straight through to console.warn
//   (:51). A handler-based net would never see them.
// - The worker's console IS vitest's own custom Console, installed at
//   worker init before any test code runs
//   (chunks/base.B6Opl8PE.js:61-62) and forwarded over RPC per call
//   (chunks/console.3WNpx0tS.js); the reporter's silent flag decides
//   only whether the main process PRINTS what arrived. Every Vue
//   warning funnels through console.warn
//   (runtime-core.esm-bundler.js:51) inside the worker, so wrapping
//   it here sees every warning in BOTH environments — the property
//   the two reporters demand (mutations demonstrate the red in both).
//
// The gate adds nothing else to the test configuration (D-421: no
// testTimeout, no pool or worker caps). It swallows nothing either:
// every call is forwarded unchanged, so the reporter still prints
// what it would print and the count is purely additive. The matrix
// specs' per-mount warnHandler filters swallow their designed classes
// BEFORE any console call (T-443/D-425), so those never reach this
// counter — and those filters' re-emit branch feeds every other
// class INTO it, keeping a future real warning loud here too.
//
// Two configuration assumptions the gate rests on (round-1 P3-3),
// both the vitest defaults this project does not override (D-421):
// `isolate: true` is what starts the counter at zero for each file
// (a `--no-isolate` run would share the module across files and
// accumulate counts), and the default `sequence.hooks: 'stack'` is
// what makes this file's afterAll the LAST hook to run, so warnings
// emitted inside another hook's tail (an awaited console.warn in a
// spec's own afterAll) still land before the check. A run with
// `--sequence.hooks=list|parallel` can let such a tail warning
// through — the checks run with the defaults.
import { afterAll } from 'vitest'

let unhandledVueWarnings = 0

// The custom console's methods use `this` (node:console's Console
// prototype), so the captured function must stay bound to the
// instance it came from.
const chainedWarn = console.warn.bind(console)

console.warn = (...args) => {
  const first = args[0]
  // The bare `[Vue warn]` prefix, not `[Vue warn]: `: most warnings
  // carry the colon (runtime-core's warn$1, :45), but two installed
  // channels print WITHOUT it — the compiler's defaultOnWarn
  // (@vue/compiler-core/dist/compiler-core.esm-bundler.js:1304-1305)
  // and normalizeCssVarValue on the useCssVars path
  // (@vue/shared/dist/shared.esm-bundler.js:574-580) — and the gate's
  // contract is any [Vue warn], not the colon-shaped subset
  // (round-1 P2-1).
  if (typeof first === 'string' && first.startsWith('[Vue warn]')) {
    unhandledVueWarnings++
  }
  chainedWarn(...args)
}

afterAll(() => {
  if (unhandledVueWarnings > 0) {
    // The count only — the warning text itself is not interpolated
    // into diagnostics (rule 8); the reporter prints the full lines
    // it received, and `--reporter=default` shows them under an
    // agent reporter too.
    throw new Error(
      `[Vue warn] gate (D-433): ${unhandledVueWarnings} [Vue warn] ` +
        'line(s) reached the console — nothing may pass the per-site ' +
        'filters. Run with --reporter=default to see them; a ' +
        'legitimate new site gets its own targeted filter (the ' +
        'D-425 posture), never a wider allowlist.',
    )
  }
})
