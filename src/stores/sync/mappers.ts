// The wire → view-model mappers of the sync domain (T-155, the boundary
// rule of the 2026-11-26 architecture review, per the T-153/T-154
// precedents).
//
// PURE functions, one direction: a wire answer or event payload in, a
// view-model out. The store serves ONLY these view-models — raw wire
// shapes never leak past this module, and no field the wire does not
// serve is fabricated here.
//
// The wire's `verdict` and per-project `status` ride as plain strings
// (the backend's §6.2 vocabulary literals). The narrowing tables below
// are the boundary's honesty: a literal outside the closed vocabulary
// is a contract bug and THROWS loudly (the D-277 posture — unreachable
// through the command family; a vocabulary drift must not render as
// silent garbage).
//
// Timestamps: the display stamp is formatted HERE and only through
// src/date (`formatDateTime`, UI-020's local time with the zone) — no
// hand-rolled formatting anywhere in the domain. The options parameter
// exists so tests can pin a locale/zone deterministically; production
// (the store) calls with the defaults (the system's own locale/zone).
//
// Identity: summary rows key by the project row id, dirty folds key by
// the event's `project_id` — never a display name (the D-112 posture).

import { formatDateTime, type FormatDateOptions } from '../../date'
import type { ErrorCode } from '../../ipc'
import type {
  DirtyEventWire,
  ProjectDirtyChangeWire,
  SyncCancelOutcomeWire,
  SyncProgressEventWire,
  SyncRunSummaryWire,
  SyncStatusWire,
} from '../../ipc/contract'
import type { ProjectColumn } from '../projects/types'
import type {
  DirtyRow,
  SyncCancelOutcomeView,
  SyncProgressView,
  SyncProjectOutcome,
  SyncRunCounts,
  SyncRunProjectRow,
  SyncRunSummaryView,
  SyncSummaryRow,
  SyncStatusView,
  SyncVerdict,
} from './types'

/** The §6.2 run verdicts, in table order (the closed vocabulary). */
const VERDICTS: readonly SyncVerdict[] = ['success', 'partial', 'failed', 'aborted', 'interrupted']

/**
 * Narrows the wire's plain-string verdict into the closed vocabulary.
 * An unknown literal is a contract bug: it throws, naming the class
 * and the expected members (schema words) — the offending literal is
 * by definition NOT a member, so it never interpolates (rule 8's
 * class-only diagnostics, D-452).
 */
export function toVerdict(raw: string): SyncVerdict {
  const verdict = VERDICTS.find((candidate) => candidate === raw)
  if (verdict === undefined) {
    throw new Error(`unknown sync run verdict (one of: ${VERDICTS.join(', ')})`)
  }
  return verdict
}

/** The §6.2 per-project statuses, in table order (the closed vocabulary). */
const OUTCOMES: readonly SyncProjectOutcome[] = [
  'written',
  'unchanged',
  'skipped',
  'failed',
  'not_started',
]

/**
 * Narrows the wire's plain-string per-project status into the closed
 * vocabulary; an unknown literal throws (the verdict rule above —
 * class-only, the raw wire text never interpolates).
 */
export function toProjectOutcome(raw: string): SyncProjectOutcome {
  const outcome = OUTCOMES.find((candidate) => candidate === raw)
  if (outcome === undefined) {
    throw new Error(`unknown sync project status (one of: ${OUTCOMES.join(', ')})`)
  }
  return outcome
}

/**
 * Narrows the `sync_cancel` answer into the store's three-state view
 * (§9.4 phase 2 step 3, D-210). The wire is a serde-tagged union whose
 * members carry no payload, so the tag IS the whole fact; an unknown
 * tag is a contract bug and throws (the verdict rule above — the raw
 * wire text never interpolates).
 */
export function toCancelOutcome(wire: SyncCancelOutcomeWire): SyncCancelOutcomeView {
  switch (wire.outcome) {
    case 'cancelled':
    case 'tooLate':
    case 'nothingToCancel':
      return wire.outcome
    default:
      throw new Error(`unknown sync cancel outcome (one of: cancelled, tooLate, nothingToCancel)`)
  }
}

/**
 * The §10 error codes, in the wire union's order (the closed
 * vocabulary). The table is the runtime list AND the completeness pin:
 * `satisfies Record<ErrorCode, true>` fails `vue-tsc` on a code the
 * union gains without joining here, and on a typo'd key alike (a
 * typo'd key is no member of the union).
 */
const ERROR_CODE_PRESENT = {
  E_SYNC_RUNNING: true,
  E_NOT_A_REPO: true,
  E_PROJECT_UNAVAILABLE: true,
  E_NO_WRITE_ACCESS: true,
  E_TARGET_IS_DIR: true,
  E_TARGET_BROKEN_LINK: true,
  E_TARGET_OUTSIDE_ROOT: true,
  E_MARKERS_INVALID: true,
  E_NOT_UTF8: true,
  E_BACKUP_FAILED: true,
  E_DISK_FULL: true,
  E_FILE_LOCKED: true,
  E_WRITE_FAILED: true,
  E_VERIFY_FAILED: true,
  E_CONTENT_RESERVED: true,
  E_VALIDATION: true,
  E_DB_LOCKED: true,
  E_DB_CORRUPT: true,
  E_DB_TOO_NEW: true,
  E_RESTORE_SOURCE_MISSING: true,
  E_UPDATE_FAILED: true,
  E_INTERNAL: true,
} as const satisfies Record<ErrorCode, true>

/** The §10 codes as a runtime list (the keys of the table above). */
const ERROR_CODES = Object.keys(ERROR_CODE_PRESENT) as ErrorCode[]

/**
 * Narrows the wire's plain-string §10 code into the closed vocabulary;
 * an unknown literal throws (the verdict rule above — class-only).
 * The code table is 22 members, too wide to ride the message inline:
 * the sentence names the §10 table instead (the reading-2 form's
 * larger-vocabulary branch, D-452).
 */
export function toErrorCode(raw: string): ErrorCode {
  const code = ERROR_CODES.find((candidate) => candidate === raw)
  if (code === undefined) throw new Error('unknown error code: not a §10 code')
  return code
}

/**
 * Joins the last run's per-project rows with the projects store's
 * columns into the summary table's display rows (OUT-009, MAIN-024;
 * T-203/D-357): one row per run row, in the run's own order (the
 * wire's `sort_order`), with the column's display name joined by id.
 *
 * - An id the columns do not hold (a project archived after the run —
 *   the columns serve active rows only) renders the given
 *   `fallbackName` label and NEVER vanishes: the summary is a
 *   historical record and OUT-009's AC counts every project exactly
 *   once (the D-352 join direction with the recorded difference — the
 *   confirm list may drop an unknown id, this table may not).
 * - The refusal facts cross as the wire serves them: the code narrows
 *   through `toErrorCode`, the class-only message rides verbatim, and
 *   both stay `null` on the written/unchanged/not_started rows. A
 *   refusal fact on a row whose status names no refusal is a contract
 *   lie and throws (the `toProgressView` posture); so is a
 *   skipped/failed row without its code.
 */
export function toSummaryDisplayRows(
  rows: readonly SyncRunProjectRow[],
  columns: readonly ProjectColumn[],
  fallbackName: string,
): readonly SyncSummaryRow[] {
  const names = new Map(columns.map((column) => [column.id, column.name]))
  // The summary keys its rows by the project id; a repeated id in one
  // run's rows would break OUT-009's one-row-per-project AC and
  // duplicate the render keys — the sync_run_projects primary key
  // (sync_run_id, project_id) makes the arm unreachable through the
  // real backend, and the mapper throws on it anyway (the D-277
  // vocabulary posture: a schema lie never renders as garbage;
  // round-2 P3-5).
  const seen = new Set<string>()
  return rows.map((row) => {
    if (seen.has(row.projectId)) {
      throw new Error(`sync run rows repeat a project id`)
    }
    seen.add(row.projectId)
    const project = names.get(row.projectId) ?? fallbackName
    const base = {
      projectId: row.projectId,
      project,
      targetFile: row.targetPath,
      reason: row.errorMessage,
    }
    if (row.status === 'skipped' || row.status === 'failed') {
      if (row.errorCode === null) {
        throw new Error(`sync run row is ${row.status} without its error code`)
      }
      return { ...base, status: row.status, code: toErrorCode(row.errorCode) }
    }
    if (row.errorCode !== null || row.errorMessage !== null) {
      throw new Error(`sync run row is ${row.status} with refusal facts`)
    }
    return { ...base, status: row.status }
  })
}

/**
 * Maps one finished run's wire summary to the view-model. `runErrorCode`
 * is the RUN-level §10 code the cold-start read adds (`sync_last_result`'s
 * completed arm); a summary installed from the run's own answer passes
 * null (the answer carries no run-level code — D-138's shape). The
 * optional Deserialize-half members collapse to null: the two "no code"
 * spellings the wire can hold (`NULL` and the empty string arrive as
 * undefined/null here) map to one "no fact" spelling in the view.
 */
export function toRunSummary(
  wire: SyncRunSummaryWire,
  runErrorCode: string | null,
): SyncRunSummaryView {
  const verdict = toVerdict(wire.verdict)
  // The run-level code is the cold-start read's member for a
  // non-success attempt (the wire doc, §7.10's own sentence): a code
  // beside a `success` verdict is a contract lie and throws (round-2
  // P3-4 — the row-level family's posture at the run level).
  if (verdict === 'success' && runErrorCode !== null) {
    throw new Error('sync run summary carries a run-level code on a success verdict')
  }
  const rows: SyncRunProjectRow[] = wire.projects.map((entry) => ({
    projectId: entry.project_id,
    status: toProjectOutcome(entry.status),
    targetPath: entry.target_path ?? null,
    errorCode: entry.error_code ?? null,
    errorMessage: entry.error_message ?? null,
  }))
  const counts: SyncRunCounts = {
    total: wire.projects_total,
    written: wire.projects_written,
    unchanged: wire.projects_unchanged,
    skipped: wire.projects_skipped,
    failed: wire.projects_failed,
  }
  return {
    runId: wire.run_id,
    verdict,
    startedAt: wire.started_at,
    finishedAt: wire.finished_at ?? null,
    counts,
    details: wire.details ?? null,
    rows,
    errorCode: runErrorCode,
  }
}

/**
 * Maps the `sync_status` answer to the panel's between-runs facts. The
 * last-success stamp crosses in BOTH forms — the raw DB-002 instant and
 * the display stamp (null before the first success; no fabricated date).
 */
export function toRunStatus(
  wire: SyncStatusWire,
  formatOptions?: FormatDateOptions,
): SyncStatusView {
  const lastSuccessAt = wire.last_success_finished_at ?? null
  return {
    isRunning: wire.is_running,
    lastSuccessAt,
    lastSuccessAtLabel:
      lastSuccessAt === null ? null : formatDateTime(lastSuccessAt, formatOptions),
    lastAttemptPartial: wire.last_attempt_partial,
  }
}

/**
 * Maps a `sync://progress` payload to the live run's facts. The phase
 * word crosses as the shared closed union (the wire type IS the view
 * type — nothing to narrow); the NUMBERS are contract-checked: `done`
 * counts terminal verdicts against the run's fixed total, so
 * `done > total` (or a negative member) is a wire lie — a contract bug
 * that throws, never a rendered negative progress.
 */
export function toProgressView(payload: SyncProgressEventWire): SyncProgressView {
  const { phase, done, total } = payload
  if (done < 0 || total < 0 || done > total) {
    throw new Error(`sync progress numbers disagree: done=${done} total=${total}`)
  }
  return { phase, done, total }
}

/**
 * Folds one `state://dirty` diff into the dirty id set (pure — returns
 * the next set). Every change is ABSOLUTE: `dirty: true` admits the id,
 * `dirty: false` removes it, so the fold is order-convergent under the
 * event's at-least-once delivery (a superseded change is corrected by
 * the later pass's diff; a replayed one is idempotent). A duplicate id
 * inside one payload keeps the LAST change, like one backend pass's net
 * effect. Unknown ids join the set freely — the read-backed rows (see
 * `toDirtyRows`) decide visibility, and the next read reconciles.
 */
export function foldDirtyEvent(
  current: ReadonlySet<string>,
  payload: DirtyEventWire,
): ReadonlySet<string> {
  const changes = new Map<string, ProjectDirtyChangeWire['dirty']>()
  for (const change of payload.changes) changes.set(change.project_id, change.dirty)
  if (changes.size === 0) return current
  const next = new Set(current)
  for (const [projectId, dirty] of changes) {
    if (dirty) next.add(projectId)
    else next.delete(projectId)
  }
  return next
}

/**
 * Builds the last-success stamp pair for a freshly learned instant: the
 * raw DB-002 string beside its display form (the panel's MAIN-024
 * rendering). The store folds a completed run's `finished_at` through
 * this — the same pair shape the `sync_status` mapper serves, one
 * formatting path for both entrances.
 */
export function toLastSuccess(
  instant: string,
  formatOptions?: FormatDateOptions,
): { raw: string; label: string } {
  return { raw: instant, label: formatDateTime(instant, formatOptions) }
}

/**
 * Joins the dirty id set with the projects store's columns into the
 * dirty list's rows (MAIN-026): one row per dirty project, in the
 * columns' wire order (`sort_order`, ALG-001 — the seed's pending list
 * order). An id the columns do not hold yields no row — a benign race
 * under the event's at-least-once delivery (a row archived between the
 * read and the event; DB-014 keeps archived rows out of the dirty
 * verdicts), reconciled by the next read (the read is the truth).
 * Same-named projects stay distinct rows: the join is by id alone.
 */
export function toDirtyRows(
  columns: readonly ProjectColumn[],
  dirtyIds: ReadonlySet<string>,
): readonly DirtyRow[] {
  return columns
    .filter((column) => dirtyIds.has(column.id))
    .map((column) => ({ id: column.id, name: column.name }))
}
