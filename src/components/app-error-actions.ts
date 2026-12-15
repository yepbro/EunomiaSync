// The "what to do" half of the UI-011 error alert (T-143): the §10
// user-action column, grouped. Spec §10 gives each ErrorCode a user
// action; twenty-two codes collapse onto eighteen action groups
// wherever the §10 actions genuinely coincide:
//
// - `fixTarget` — `E_TARGET_IS_DIR`/`E_TARGET_BROKEN_LINK`/
//   `E_TARGET_OUTSIDE_ROOT` (one §10 row, "fix the target");
// - `restoreFromBackup` — `E_WRITE_FAILED`/`E_VERIFY_FAILED` (one §10
//   row, "restore the file from the backup if needed");
// - `retry` — `E_DB_LOCKED` ("retry") and `E_UPDATE_FAILED` ("retry
//   later"). `E_SYNC_RUNNING` keeps its own `wait` group: §10's remedy
//   there ("wait until it finishes") presumes a running operation the
//   other two do not have (round-1 review P3-1);
// - `restart` — `E_INTERNAL` ("restart the app; report the problem if
//   it repeats", T-658/D-645).
//
// Every other code keeps its §10-specific action (`E_RESTORE_SOURCE_
// MISSING`'s "Pick another copy" included, BKP-012/T-353): merging
// further (say access-rights with disk-space) would blur concrete
// instructions the spec spells out.
//
// The group is keyed by `code`, not by `message_key`: §10's action
// column is per-code, the ErrorCode union is closed (a new code fails
// the `satisfies` check below until it joins a group), and message-
// family keys ride their code's group for free — keying by the open
// `message_key` string would need a lookup rule per family and could
// miss one.
//
// The one sanctioned exception is `ERROR_ACTION_OVERRIDES`: a family
// key whose §10 row is knowingly the wrong advice. Today exactly one —
// `errors.update_migration_failed` (UPD-004, produced by
// `DbInitError::app_error` in `db.rs`): a rolled-back migration has
// nothing "running" and nothing to retry into; the remedy is to
// install the previous version, and the producing code documents that
// "the UI shows the UPD-004 instruction, not the §10 row's prose".
// The override map's keys are open strings (family keys are an open
// vocabulary, D-034): a typo'd key simply never matches and the code's
// group applies — the pin test walks the values into the catalog.
//
// The second override is `ERROR_RECOVERY_ACTION_OVERRIDES` (T-438,
// D-395): codes whose §10 user action presumes the main window's
// context and is UNDOABLE on the recovery screen (the E_DB_CORRUPT
// mode screen, D-330). Today exactly one — `E_VALIDATION` ("fix the
// field"): the recovery screen has no input fields, and a refused
// `db_restore_backup` answers the shared `errors.validation` family,
// so the §10 form advice renders there as dead text. On a recovery
// surface such a code answers §10's own E_DB_CORRUPT remedy — the
// existing `dbRecovery` group ("Pick a database copy on the recovery
// screen, or start with an empty database."). The CONTEXT ("this is a
// recovery surface") is caller knowledge — AppErrorAlert's
// `recoveryMode` prop, set only by RecoveryScreen (the screen is the
// sole owner of that fact, D-395) — while the code→remedy mapping
// stays here with the rest of the §10 table. Codes whose §10 action
// stays doable on the screen (`E_DB_LOCKED` "retry", `E_DISK_FULL`
// "free up space") and the recovery-native `E_RESTORE_SOURCE_MISSING`
// ("pick another copy") deliberately do not join: the override must
// not blanket-replace every code rendered there.
//
// The module also carries the §10-code-keyed display facts beyond the
// action column: `ERROR_NO_CHANGES`/`errorNoChangesKey` (T-204, D-363)
// answers "was anything written?" for the codes whose failure
// guarantees it — the BKP-005/S10 no-write reassurance both error
// surfaces consult.

import type { ErrorCode } from '../ipc'
import type { CatalogKey } from '../i18n'

/**
 * The §10 user-action groups. The value is the action group id; the
 * catalog key is `errors.actions.<id>`. `satisfies Record<ErrorCode,
 * string>` makes the map exhaustive over the closed ErrorCode union —
 * adding a code without a group is a compile error.
 */
export const ERROR_ACTION_GROUPS = {
  E_SYNC_RUNNING: 'wait',
  E_DB_LOCKED: 'retry',
  E_UPDATE_FAILED: 'retry',
  E_NOT_A_REPO: 'pickRepoRoot',
  E_PROJECT_UNAVAILABLE: 'relocate',
  E_NO_WRITE_ACCESS: 'fixAccess',
  E_TARGET_IS_DIR: 'fixTarget',
  E_TARGET_BROKEN_LINK: 'fixTarget',
  E_TARGET_OUTSIDE_ROOT: 'fixTarget',
  E_MARKERS_INVALID: 'pasteMarkerBlock',
  E_NOT_UTF8: 'reencode',
  E_BACKUP_FAILED: 'fixCauseAndRetry',
  E_DISK_FULL: 'freeSpace',
  E_FILE_LOCKED: 'closeAndRetry',
  E_WRITE_FAILED: 'restoreFromBackup',
  E_VERIFY_FAILED: 'restoreFromBackup',
  E_CONTENT_RESERVED: 'removeMarkerLine',
  E_VALIDATION: 'fixField',
  E_DB_CORRUPT: 'dbRecovery',
  E_DB_TOO_NEW: 'updateApp',
  E_RESTORE_SOURCE_MISSING: 'pickAnotherCopy',
  E_INTERNAL: 'restart',
} as const satisfies Record<ErrorCode, string>

/** An action group id; the catalog key is `errors.actions.<id>`. */
export type ErrorActionGroupId =
  | (typeof ERROR_ACTION_GROUPS)[ErrorCode]
  | (typeof ERROR_ACTION_OVERRIDES)[keyof typeof ERROR_ACTION_OVERRIDES]

/**
 * Family message keys whose §10 row is knowingly wrong advice, mapped
 * to their own action group (see the module docs for the UPD-004
 * case). Consulted before the code map, on an exact key match.
 */
export const ERROR_ACTION_OVERRIDES = {
  'errors.update_migration_failed': 'installPreviousVersion',
} as const

/**
 * Codes whose §10 user action presumes the main window's context —
 * undoable on the recovery screen — mapped to the replacement action
 * group (the module docs' E_VALIDATION case, T-438/D-395). Consulted
 * only when the caller declared a recovery surface (the
 * `recoverySurface` option), after the family-key override and before
 * the code's §10 group. Deliberately PARTIAL, the ERROR_NO_CHANGES
 * pattern: only a code whose §10 action is undoable there joins, and
 * the `Partial<Record<ErrorCode, ErrorActionGroupId>>` annotation
 * keeps a typo'd key — no union member — and a non-catalog value
 * compile errors.
 */
export const ERROR_RECOVERY_ACTION_OVERRIDES: Partial<Record<ErrorCode, ErrorActionGroupId>> = {
  E_VALIDATION: 'dbRecovery',
}

// The no-write half (T-204, BKP-005/S10): codes whose failure
// CONTRACTUALLY guarantees no project file was changed. BKP-005
// ("There is no forced write without a backup") and S10's success line
// ("no project file is changed") make the fact a property of the code
// itself — the phase-2 stop aborts before any write — so the display
// states it as static copy keyed by the code, never derived from row
// tallies. Deliberately PARTIAL: only a code with a guaranteed no-write
// fact joins (the `Partial<Record<ErrorCode, CatalogKey>>` annotation
// keeps a typo'd key — no union member — and a non-catalog value
// compile errors); the write-phase codes
// (`E_WRITE_FAILED`/`E_VERIFY_FAILED`) must never join — files DID
// change there.
export const ERROR_NO_CHANGES: Partial<Record<ErrorCode, CatalogKey>> = {
  E_BACKUP_FAILED: 'errors.noChanges.backup',
}

/**
 * The no-write reassurance's catalog key for a code, or null when the
 * code carries no such fact (the common case — the consumer renders
 * nothing).
 */
export function errorNoChangesKey(code: ErrorCode): CatalogKey | null {
  return ERROR_NO_CHANGES[code] ?? null
}

/**
 * The catalog key of the user action for an error: the family-key
 * override when one matches `messageKey` exactly, else — on a recovery
 * surface (`options.recoverySurface`, T-438/D-395) — the recovery
 * override of the code when one exists, else the §10 group of the
 * code. Action messages may interpolate the error's `params` (the
 * UPD-004 override does — the backup path; the recovery remedy carries
 * no placeholder).
 */
export function errorActionKey(
  code: ErrorCode,
  messageKey: string,
  options?: { recoverySurface?: boolean },
): `errors.actions.${ErrorActionGroupId}` {
  // Own-property lookup, not `in`: an inherited Object.prototype name
  // ("toString", …) must fall through to the code's group, not read a
  // function off the prototype chain and build a bogus catalog key.
  const overridden = Object.prototype.hasOwnProperty.call(ERROR_ACTION_OVERRIDES, messageKey)
    ? ERROR_ACTION_OVERRIDES[messageKey as keyof typeof ERROR_ACTION_OVERRIDES]
    : undefined
  if (overridden !== undefined) return `errors.actions.${overridden}`
  // The recovery-surface override (D-395): a code whose §10 action
  // presumes a form answers the screen's own §10 remedy there. Off a
  // recovery surface the table is never consulted — the same envelope
  // keeps the code's §10 group everywhere else.
  if (options?.recoverySurface === true) {
    const recovery = ERROR_RECOVERY_ACTION_OVERRIDES[code]
    if (recovery !== undefined) return `errors.actions.${recovery}`
  }
  return `errors.actions.${ERROR_ACTION_GROUPS[code]}`
}
