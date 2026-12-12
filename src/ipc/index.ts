// The IPC facade (T-141) — the app's single access point to Tauri.
//
// Components and stores import `ipc` from `src/ipc` and NEVER the
// generated bindings directly (D-003's line: no raw `invoke()`; this module
// is where a future ESLint pin scopes `../bindings` to `src/ipc/**`).
//
// The backend is chosen once, at module load, from the `VITE_IPC_MOCK`
// environment flag (see `./mode`):
//
// - `VITE_IPC_MOCK=1 pnpm dev`  — the UI runs in a plain browser, no Rust,
//   served by the mock layer over deterministic fixtures (README →
//   "Development without Rust").
// - Vitest sets the flag through `test.env` in `vite.config.ts`, so every
//   component test exercises the same mocks e2e will.
// - `pnpm e2e` — playwright.config.ts starts its Vite dev server with the
//   flag (webServer.env), the same switch (spec §15.1's "mocked IPC
//   backend").
// - Unset (production build, `tauri dev`) — the real generated commands.
//
// Events: the same switch serves the §7.10 events — `ipc.events`
// (T-417/D-373, the D-112 follow-up this module's header recorded as
// the facade line). `src/bindings.ts` generates all six names with
// their payload types and `listen`/`once` (`sync://progress` since
// T-119); on the real side subscription runs behind the
// `core:event:allow-listen`/`-unlisten` grant (T-246/D-116), while the
// same generated objects carry `emit`/`emitTo` — ACL-denied in the
// webview, emitting stays Rust-only (SEC-001) — and the facade lifts
// the subscription half only (`./events`: the real arm wraps the
// generated `listen`, the mock arm routes to the mock bus of
// `./mock/events` — all six events bus-backed since the `state://dirty`
// source landed (T-423, the D-121 lineage; D-298's honest-empty arm is
// gone). The contract is `on(listener) → unsubscribe`
// with a synchronous handle on both sides (D-373 reading 2).

import { realCommands, type IpcCommands } from './contract'
import type { AppErrorWire } from './contract'
import { mockCommands } from './mock/commands'
import { mockIpcEvents, realIpcEvents, type IpcEvents } from './events'
import type { IpcBackendKind } from './mode'

// The selection is written INLINE (not through `mockEnabled()`) on purpose:
// Vite replaces `import.meta.env.VITE_IPC_MOCK` with a literal at build
// time, the comparison folds, and the bundler drops the entire mock layer
// from the production bundle (verified: no mock markers in `dist/` —
// D-141's property, re-verified for the events seam by T-417's round 2).
// The drop is a PROPERTY the mock modules must keep: their top level
// stays side-effect-free — object literals with lazy arrows referencing
// the mock internals inside the bodies (the mock/commands idiom; the
// events arm in ./events is the same shape), `#__PURE__` on any
// unavoidable construction (mock/events.ts's bus) — or the retained
// dead arm ships the mock to production. A function call here would
// keep the branch opaque and ship ~5 kB gzip of dead mock code. The
// accepted spellings must stay in sync with `mockEnabled` in ./mode —
// its spec (mode.spec.ts) is the truth table.
const MOCK_FLAG = import.meta.env.VITE_IPC_MOCK
const mocked = MOCK_FLAG === '1' || MOCK_FLAG === 'true'

/** The backend this page load serves ('mock' or 'tauri'). */
export const backend: IpcBackendKind = mocked ? 'mock' : 'tauri'

/** The app's commands: the generated surface, mock-backed when flagged. */
export const commands: IpcCommands = mocked ? mockCommands : realCommands

/**
 * The app's §7.10 events (T-417/D-373): the unified `on` → unsubscribe
 * surface, the mock bus under the flag, the wrapped generated events
 * without it. The same inline fold as `commands` — see the header.
 */
export const events: IpcEvents = mocked ? mockIpcEvents : realIpcEvents

/** The facade object — import this, not the internals above. */
export const ipc = { backend, commands, events } as const

export { IPC_MOCK_ENV } from './mode'
export type { IpcBackendKind }
export type { IpcEvent, IpcEvents } from './events'
// Wire types UI code may need (the AppError alert renders one; D-003:
// components reach the contract through this facade, never bindings).
// DbBackupInfo: the recovery screen's row type (T-219).
export type { AppErrorWire, ErrorCode, DbBackupInfo } from './contract'

/**
 * Is this rejection the §7.10 envelope the contract promises? The
 * discriminative fields all must hold — an envelope without its `params`
 * record is not one either (a consumer would render `params` as
 * undefined). A rejection that fails the guard is a wiring bug, not a
 * presentable error: callers mark nothing and keep their previous state
 * (the projects store's quiet posture).
 *
 * The D-282 follow-up's lift: the guard had two local twins (the
 * projects store's and the Archived-projects window's) with the rule
 * "lifts into the facade when a fourth caller lands" — T-157's
 * manual-add flow is that caller, so this copy is canonical; the two
 * older twins re-pointed here with T-439 (their cards' pass).
 */
export function asAppErrorWire(value: unknown): AppErrorWire | null {
  if (typeof value !== 'object' || value === null) return null
  const candidate = value as { code?: unknown; message_key?: unknown; params?: unknown }
  const paramsIsRecord =
    typeof candidate.params === 'object' &&
    candidate.params !== null &&
    !Array.isArray(candidate.params)
  return typeof candidate.code === 'string' &&
    typeof candidate.message_key === 'string' &&
    paramsIsRecord
    ? (value as AppErrorWire)
    : null
}

/**
 * Is this rejection the recovery-mode verdict — the no-database
 * fallback `managed_db` answers for every database command when no `Db`
 * is managed (`src-tauri/src/app_support.rs`, the recorded D-037 fallback
 * with the `NoDatabase` diagnostic)? The diagnostic tag decides, not
 * the code: a plain `E_DB_LOCKED` (a busy lock past its retries) names
 * no `NoDatabase` kind and is not the mode.
 *
 * A live session answering this envelope is exactly the §10
 * `E_DB_CORRUPT` recovery mode: the corrupt startup leaves the
 * process alive with NO database managed (D-049), and since T-440
 * the two TYPED init refusals (too-new, rolled-back migration) leave
 * it alive database-less too — those answer their own parked
 * envelopes over the same funnel (D-397), not this one, so the
 * diagnostic tag still decides the mode. The recovery screen's entry
 * probe (App.vue's startup read) checks this predicate on its
 * refusal.
 */
export function isRecoveryModeEnvelope(error: AppErrorWire): boolean {
  return error.code === 'E_DB_LOCKED' && error.details?.os_kind === 'NoDatabase'
}

/**
 * Is this rejection the §10 `E_DB_TOO_NEW` verdict — the startup
 * gate's typed envelope (db.rs `reject_too_new` → `DbInitError::TooNew`
 * → `app_error`: params `path`, `database_schema_version`,
 * `app_schema_version`, the code's own default message key)? The code
 * is produced only by the gate and carries no message family, so the
 * code alone decides. DB-004's own sentence names the answer: "the app
 * shows a message suggesting an app update" — App.vue's startup probe
 * renders that message screen on this verdict (T-220).
 */
export function isDbTooNewEnvelope(error: AppErrorWire): boolean {
  return error.code === 'E_DB_TOO_NEW'
}

/**
 * Is this rejection the UPD-004 migration-failure verdict — the
 * rolled-back migration's typed envelope (`DbInitError::Migration`
 * with its pre-migration copy: `E_UPDATE_FAILED` carrying the
 * deliberate `errors.update_migration_failed` key, db.rs's
 * `app_error`)? The CODE alone decides nothing: `E_UPDATE_FAILED` is
 * the §10 registry's generic carrier and a plain one (the About
 * window's failed check/install) arrives in healthy sessions — the
 * override key is the verdict's discriminator, the same "the
 * diagnostic decides, not the code" posture as
 * `isRecoveryModeEnvelope` above. UPD-004's sentence names the answer:
 * the previous version must be installed, pointing to the
 * `db-backups/pre-migration-*` copy — the action override interpolates
 * the copy's path (`errors.actions.installPreviousVersion`,
 * app-error-actions.ts's one sanctioned family override).
 */
export function isMigrationFailureEnvelope(error: AppErrorWire): boolean {
  return error.code === 'E_UPDATE_FAILED' && error.message_key === 'errors.update_migration_failed'
}
