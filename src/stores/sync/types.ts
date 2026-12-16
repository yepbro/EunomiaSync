// The sync domain's component-facing types (T-155, the wire → view-model
// boundary of the 2026-11-26 architecture review, per the T-153/T-154
// precedents).
//
// The family below began as the seed demo's shapes moved here VERBATIM
// (T-155); the boundary has since matured along its cards: the pending
// row keeps the seed's shape (UnsyncedChangesList's two columns), while
// the summary row is the live window's PRODUCTION display row since
// T-203 (D-357) — id-keyed, joined in ./mappers `toSummaryDisplayRows`
// from the store's run rows and the projects columns, its code narrowed
// to the closed §10 union. The dependency direction is unchanged: dev
// seed → production types, never the reverse.
//
// NAME NOTE (historical, kept for the record): the seed family once
// carried a four-literal `SyncStatus` row enum beside the wire's
// `sync_status` ANSWER type of the same name; the row enum died with
// the skeleton that read it (T-203, D-357) — the production row-status
// enum is `SyncProjectOutcome` below (five §6.2 literals, `not_started`
// included), and the wire answer remains `SyncStatusWire` (src/ipc/
// contract's re-export).
//
// The OTHER half of the boundary is the store's view-models (the shapes
// src/stores/sync/store.ts serves, mapped from the wire by
// src/stores/sync/mappers.ts). They carry exactly what the wire serves:
// no field is fabricated. In particular the pending rows (`DirtyRow`)
// carry NO target file — the fold's view-model is `{ id, name }` only
// (the seed demo's `targetFile` is seed data); the live dialog fills the
// file column through per-id `project_target_path` reads, a freshness
// read (the store's columns are a cached snapshot), not a missing wire
// field — `projects_list` has served path/scheme since T-632/D-627 (the
// flattened `ProjectDto`, D-627). The summary rows DO carry the wire's
// `target_path` (`sync_last_result` serves it).

import type { ErrorCode } from '../../ipc'
import type { SyncPhaseWire } from '../../ipc/contract'

/* ------------------------------------------------------------------ *
 * The components' row shapes.
 * ------------------------------------------------------------------ */

/**
 * One per-project row of the sync run summary — the display row the
 * summary table renders (OUT-009, UI-011; D-357). Identity is the
 * project row id (`projectId`: §6.9 names are legally non-unique, the
 * render keys on the id). A discriminated union on `status`: only the
 * skipped and failed rows carry the `E_*` code (narrowed to the closed
 * §10 union); the what-to-do hint derives from the code in the
 * component (`errorActionKey` — the §10 user action, UI-011's
 * what-to-do answer). `targetFile` is the wire's `target_path`
 * verbatim (§9.4 phase 1 step 2's spelling; null when the run served
 * none); `reason` is the wire's class-only `error_message` (null on
 * the rows OUT-009 gives no reason — the cell renders an em-dash).
 */
export type SyncSummaryRow =
  | {
      readonly projectId: string
      readonly status: 'written' | 'unchanged' | 'not_started'
      readonly project: string
      readonly targetFile: string | null
      readonly reason: string | null
    }
  | {
      readonly projectId: string
      readonly status: 'skipped' | 'failed'
      readonly project: string
      readonly targetFile: string | null
      readonly reason: string | null
      readonly code: ErrorCode
    }

/**
 * One row of the "Unsynced changes" view (MAIN-026): the dirty project
 * and its target file (scheme C writes `<STEM>.project.md`, §9.4).
 * `id` is the project row id — the row identity everywhere (the T-155
 * boundary rule): project NAMES are legally non-unique (§6.9 saves a
 * duplicate; the dirty join keeps same-named rows distinct by id
 * alone), so the render keys on the id, never on the name.
 */
export type SyncPendingRow = {
  readonly id: string
  readonly project: string
  readonly targetFile: string
}

/* ------------------------------------------------------------------ *
 * The store's view-models (the wire → view-model boundary; nothing
 * raw crosses out of src/stores/sync/store.ts).
 * ------------------------------------------------------------------ */

/** §9.4's phase words, as the `sync://progress` wire carries them. */
export type SyncPhase = SyncPhaseWire

/**
 * The run's verdict — the store's §6.2 status literal, narrowed from
 * the wire's plain string (the closed vocabulary the backend writes;
 * an unknown literal is a contract bug and the mapper throws).
 * `interrupted` reaches a summary only through the cold-start reader
 * (`sync_last_result` over a crash-recovered attempt's row).
 */
export type SyncVerdict = 'success' | 'partial' | 'failed' | 'aborted' | 'interrupted'

/**
 * One project's outcome inside a run summary — the `sync_run_projects`
 * row's §6.2 status literal, narrowed from the wire's plain string
 * (`not_started` is the undecided rest a stop leaves).
 */
export type SyncProjectOutcome = 'written' | 'unchanged' | 'skipped' | 'failed' | 'not_started'

/**
 * The live run's progress facts, as the `sync://progress` event folds
 * them (SYS-003, MAIN-026's live "k of N" region): the phase word and
 * the two numbers. `done` counts the run's projects with a terminal
 * §9.4 verdict so far; `total` is the run's active project count,
 * constant for the whole run.
 */
export type SyncProgressView = {
  readonly phase: SyncPhase
  readonly done: number
  readonly total: number
}

/**
 * The `sync_cancel` answer's three states (§7.10, §9.4 phase 2 step 3,
 * D-210), as the store's `cancel()` serves them: `cancelled` — the
 * request was latched onto a live run that had not passed the point of
 * no return (its single consultation still ahead — ADVISORY: the run's
 * own `sync_run` answer, the `aborted` summary, stays the
 * authoritative outcome); `tooLate` — the run already passed it, the
 * latch is the harmless no-op and the run finishes visibly;
 * `nothingToCancel` — no run is live (the converging no-op). A state,
 * never an error: §10's vocabulary names no code for a declined
 * cancel, and the run's own answer carries every fact a consumer
 * needs.
 */
export type SyncCancelOutcomeView = 'cancelled' | 'tooLate' | 'nothingToCancel'

/**
 * The sync panel's between-runs facts, as the `sync_status` read maps
 * them (MAIN-024…027). `lastSuccessAt` is the RAW DB-002 instant and
 * `lastSuccessAtLabel` its DISPLAY form (formatted through src/date
 * inside the mapper, UI-020's local time with the zone — the D-272
 * P2-1 posture: the raw rides beside the rendered stamp so a consumer
 * can render a second form without re-parsing); null before the first
 * successful sync (a `partial` attempt moves the derived time never).
 */
export type SyncStatusView = {
  readonly isRunning: boolean
  readonly lastSuccessAt: string | null
  readonly lastSuccessAtLabel: string | null
  readonly lastAttemptPartial: boolean
}

/** MAIN-024's counter chips, exactly the run row's per-status cells. */
export type SyncRunCounts = {
  readonly total: number
  readonly written: number
  readonly unchanged: number
  readonly skipped: number
  readonly failed: number
}

/**
 * One project's outcome inside the summary, as the store serves it:
 * the id-keyed view of the wire's per-project row. Identity is the
 * project row id (never the display name). The path and the §10 facts
 * ride as the wire serves them — `target_path` is the phase-1 spelling
 * (before symlink resolution), `errorCode`/`errorMessage` are null on
 * every written/unchanged/not_started row.
 */
export type SyncRunProjectRow = {
  readonly projectId: string
  readonly status: SyncProjectOutcome
  readonly targetPath: string | null
  readonly errorCode: string | null
  readonly errorMessage: string | null
}

/**
 * One finished (or stopped) run's summary, as the store serves it —
 * the wire's `SyncRunSummary` read back through the boundary (D-217's
 * shape: verdict, the counter chips, the details cell, one row per
 * project). The stamps stay RAW (DB-002 UTC strings; nothing renders
 * summary stamps today — a rendering card adds the display forms the
 * way `SyncStatusView` carries them). `errorCode` is the RUN-level
 * §10 code: the cold-start read's own member (`sync_last_result`'s
 * collapsed no-code spelling), always null on a summary installed
 * from the run's own answer (the run answer carries no run-level
 * code — D-138's shape).
 */
export type SyncRunSummaryView = {
  readonly runId: string
  readonly verdict: SyncVerdict
  readonly startedAt: string
  readonly finishedAt: string | null
  readonly counts: SyncRunCounts
  readonly details: string | null
  readonly rows: readonly SyncRunProjectRow[]
  readonly errorCode: string | null
}

/**
 * One row of the dirty list, as the store serves it: a dirty project
 * id joined with the projects store's column facts. Identity is the
 * row id; `name` is the display fact the "Unsynced changes" dialog
 * renders (MAIN-026). Deliberately minimal — the columns themselves
 * (label, color, status) stay the projects store's to serve; a wider
 * row is the converting card's widening, made together with whatever
 * it adds (the target file gap recorded at the top of this module).
 */
export type DirtyRow = {
  readonly id: string
  readonly name: string
}
