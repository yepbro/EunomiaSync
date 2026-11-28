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
import type {
  DirtyEventWire,
  ProjectDirtyChangeWire,
  SyncProgressEventWire,
  SyncRunSummaryWire,
  SyncStatusWire,
} from '../../ipc/contract'
import type { ProjectColumn } from '../projects/types'
import type {
  DirtyRow,
  SyncProgressView,
  SyncProjectOutcome,
  SyncRunCounts,
  SyncRunProjectRow,
  SyncRunSummaryView,
  SyncStatusView,
  SyncVerdict,
} from './types'

/** The §6.2 run verdicts, in table order (the closed vocabulary). */
const VERDICTS: readonly SyncVerdict[] = ['success', 'partial', 'failed', 'aborted', 'interrupted']

/**
 * Narrows the wire's plain-string verdict into the closed vocabulary.
 * An unknown literal is a contract bug: it throws, naming the literal
 * (a vocabulary word, not user content — the SEC-008 class rule).
 */
export function toVerdict(raw: string): SyncVerdict {
  const verdict = VERDICTS.find((candidate) => candidate === raw)
  if (verdict === undefined) throw new Error(`unknown sync run verdict: ${raw}`)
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
 * vocabulary; an unknown literal throws (the verdict rule above).
 */
export function toProjectOutcome(raw: string): SyncProjectOutcome {
  const outcome = OUTCOMES.find((candidate) => candidate === raw)
  if (outcome === undefined) throw new Error(`unknown sync project status: ${raw}`)
  return outcome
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
    verdict: toVerdict(wire.verdict),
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
