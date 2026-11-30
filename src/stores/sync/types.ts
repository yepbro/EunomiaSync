// The sync domain's component-facing types (T-155, the wire → view-model
// boundary of the 2026-11-26 architecture review, per the T-153/T-154
// precedents).
//
// The `SyncStatus`/`SyncSummaryRow`/`SyncPendingRow` family below moved
// here VERBATIM from src/dev/seed/types.ts: these are the types the
// components read, and production code must not depend on the DEV seed
// for them — the seed now imports them FROM this module (the dependency
// is inverted: dev depends on production, never the reverse). The shapes
// are unchanged on purpose: the import flips are line-only, and every
// field the components read (SyncSummaryDialog's counters and status
// badges, UnsyncedChangesList's two-column row) stays exactly as the
// seed carried it.
//
// NAME NOTE (deliberate, recorded in DECISIONS.md): the seed family's
// `SyncStatus` is the per-project ROW status enum of the summary demo
// (four literals — the seed's rows never carry `not_started`); the wire's
// `sync_status` ANSWER type is a different thing with the same name. The
// verbatim rule wins (import-line-only flips must typecheck), so both
// exist: this module's `SyncStatus` serves the components, and the wire
// answer arrives as `SyncStatusWire` (src/ipc/contract's re-export).
//
// The OTHER half of the boundary is the store's view-models (the shapes
// src/stores/sync/store.ts serves, mapped from the wire by
// src/stores/sync/mappers.ts). They carry exactly what the wire serves:
// no field is fabricated. In particular the pending rows (`DirtyRow`)
// carry NO target file — `projects_list` serves no path/scheme (the seed
// demo's `targetFile` is seed data), and MAIN-026's pending-row file
// column is the converting card's gap to close (a projects widening or
// per-project preview reads — the recorded follow-up); the summary rows
// DO carry the wire's `target_path` (`sync_last_result` serves it).

import type { SyncPhaseWire } from '../../ipc/contract'

/* ------------------------------------------------------------------ *
 * The family moved verbatim from the seed (T-367's demo shapes; the
 * seed re-exports them — components import from here).
 * ------------------------------------------------------------------ */

/** The §6.2 sync_run_projects status enum (the summary's four groups). */
export type SyncStatus = 'written' | 'unchanged' | 'skipped' | 'failed'

/**
 * One per-project row of the sync run summary (OUT-009, UI-011). A
 * discriminated union on `status`: only the skipped and failed rows
 * carry the `E_*` code and the what-to-do hint (UI-011's what-to-do
 * answer). `targetFile` is the row's rendered display path (the demo
 * targetPathOf's output — "~"-prefixed, like the projects' syncedAt
 * stamps).
 */
export type SyncSummaryRow =
  | {
      readonly status: 'written' | 'unchanged'
      readonly project: string
      readonly targetFile: string
      readonly reason: string
    }
  | {
      readonly status: 'skipped' | 'failed'
      readonly project: string
      readonly targetFile: string
      readonly reason: string
      readonly code: string
      readonly hint: string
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
