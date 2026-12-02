// The row-selection bulk assignment's pure derivation (T-183, §7.4 bulk
// operations, S6, UI-010, MAIN-007): everything the toolbar's "Assign to
// projects…" flow needs before it sends — WHICH pairs the action would
// change, the confirmation count, and the "already assigned" projection.
// This module owns NO state and NO side effects: the caller
// (useBulkAssignFlow — the shell flow's composable) composes its inputs
// from the library store, the projects store and the matrix UI-state
// owner, and sends the plan through the store's `assignmentsBulk`.
//
// THE PAIR CLASSIFICATION (D-347 reading 5) mirrors the backend's own
// bulk classification exactly (assignments.rs; the mock mirrors both):
// the enable arm writes every pair whose cell has NO assignment and
// answers every EXISTING pair into `already_assigned` without writing.
// So ASSIGN affects `none` pairs; `main`/`variant` pairs are the
// "already assigned" projection (S6's Alt: not duplicated, the variant
// not replaced — the project lands in the warning); a CUSTOM cell —
// replace or extend — is affected by NEITHER (MAIN-007: bulk operations
// never touch cells with custom text; the backend belt skips them into
// `already_assigned` regardless, and the warning deliberately does not
// name them — MAIN-007's exclusion has its own per-cell UI story). The
// cell state is read from the ONE served derivation — the store's
// `AssignmentCell` (the R4 rule's substance: no §11.2 re-derivation; the
// column flow's landed discipline, D-324 reading 2 / `bulkAffectedIds`).
//
// THE UNAVAILABLE LAW (§11.2 row 8, D-347 reading 5): an unavailable
// project's pairs enter NEITHER the count NOR the send — its cells'
// controls are disabled by the same law the keyboard walk obeys (the
// row-8 fact read through the `deriveCellState` probe, never re-derived:
// the grid's `navigableColumns` composition, D-329 reading 3).
//
// THE SEND SHAPE (D-347 reading 6): the wire is a cross product —
// instruction_ids × project_ids — and per-project heterogeneous cells
// cannot be trimmed out of ONE call. The plan therefore carries the
// WHOLE selection (normalized to the store's document order — the Set is
// orderless and the backend preserves request order) and the checked,
// AVAILABLE project ids in the given order; the backend classifies each
// pair. D-324 reading 2's confirm-count-equals-wire-shape posture is
// consciously not kept here (one transaction per §7.4's AC forbids the
// per-project split); the count's truthfulness holds through the shared
// classification, and the battery pins the answer's `changed` equaling
// the derived count over the real mock.
import type { AssignmentCell } from '../../stores/library/types'
import type { ProjectStatus } from '../../stores/projects/types'
import { deriveCellState } from './cell-state'

/**
 * The toolbar bulk flow's plan (D-347 readings 5–7): the send's shape,
 * the confirmation count and the warning's project ids in one value —
 * derived once at arm time and carried as the confirm-what-you-saw
 * snapshot (the header's `pendingBulk` posture).
 */
export type RowBulkPlan = {
  /** The send's instruction ids — the whole selection, document order. */
  readonly instructionIds: readonly string[]
  /** The send's project ids — the checked ones whose column is available,
   *  in the given (dialog payload) order. */
  readonly projectIds: readonly string[]
  /** The wire's variant: `null` = the main variant (the active-main
   *  selector, D-314's posture); a string names one alternative — the
   *  single-selected-row arm's pick. */
  readonly variantId: string | null
  /** The display name of the picked variant ('' for the main arm — the
   *  count line for that arm does not interpolate a name). */
  readonly variantName: string
  /** The pairs that would actually change — the `none` pairs over the
   *  checked, available projects (the confirmation's count, UI-010). */
  readonly affectedCount: number
  /** The projects where at least one selected instruction holds a
   *  variant-backed assignment (`main`/`variant`) — S6's "already
   *  assigned" warning names these, deduped, in the checked order.
   *  Custom-only projects are never here (reading 8). */
  readonly alreadyProjectIds: readonly string[]
}

/** One checked project as the derivation reads it: the identity plus the
 *  column status the unavailable law probes. */
export type RowBulkProject = {
  readonly id: string
  readonly status: ProjectStatus
}

/** The derivation's inputs (an object, not positional — the argument
 *  order is self-documenting; nothing here is a hot path). */
export type RowBulkInput = {
  /** The selected instruction tokens — any order, duplicates free (the
   *  ui owner's Set). */
  readonly selectedIds: readonly string[]
  /** The served instruction ids in the store's document order — the
   *  normalization reference for the send's ids. */
  readonly documentOrderIds: readonly string[]
  /** The checked projects in the dialog payload's (column) order. */
  readonly checkedProjects: readonly RowBulkProject[]
  /** The picked variant (the dialog's model). */
  readonly variantId: string | null
  /** The display name of the picked variant ('' when the main arm). */
  readonly variantName: string
  /** The store's per-pair cell read (`cellFor`). */
  readonly cellOf: (instructionId: string, projectId: string) => AssignmentCell
}

/**
 * The column's availability (§11.2 row 8) through the ONE cell-state
 * derivation — the grid's exact probe composition (`navigableColumns`,
 * D-329 reading 3): a synthetic `none` cell, the column status in, the
 * `unavailable` flag out. Never re-derived from the status directly.
 * Exported since T-450: the bulk dialog's option marking consumes the
 * same answer, no second availability machine.
 */
export const columnAvailable = (status: ProjectStatus): boolean =>
  !deriveCellState({ state: 'none', dirty: false }, { text: '', variants: [] }, { status })
    .unavailable

/**
 * The plan (D-347 readings 5–7): normalize the selection to document
 * order, drop the unavailable columns, classify every surviving pair
 * through the served cell state. Total over every input: an empty
 * selection, an empty check or an all-unavailable check each answer the
 * honest empty plan — the caller arms its no-op on `affectedCount`.
 */
export function buildRowBulkPlan(input: RowBulkInput): RowBulkPlan {
  const selected = new Set(input.selectedIds)
  const instructionIds = input.documentOrderIds.filter((id) => selected.has(id))
  const available = input.checkedProjects.filter((project) => columnAvailable(project.status))
  const projectIds = available.map((project) => project.id)

  let affectedCount = 0
  const alreadyProjectIds: string[] = []
  for (const project of available) {
    let already = false
    for (const instructionId of instructionIds) {
      const cell = input.cellOf(instructionId, project.id)
      // MAIN-007: a custom cell — replace or extend — enters neither
      // arm; the assign arm structurally excludes it (only `none`
      // affects), the projection excludes it explicitly.
      if (cell.state === 'none') affectedCount += 1
      else if (cell.state === 'main' || cell.state === 'variant') already = true
    }
    if (already) alreadyProjectIds.push(project.id)
  }

  return {
    instructionIds,
    projectIds,
    variantId: input.variantId,
    variantName: input.variantName,
    affectedCount,
    alreadyProjectIds,
  }
}
