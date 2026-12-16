// The column bulk operations' pure derivation (T-184, §7.4 bulk
// operations, UI-010, MAIN-007): the two facts the column menu's
// "Assign all visible" / "Clear column" flow needs before it sends —
// WHICH instruction rows the column's action would change, and the
// confirmation threshold. This module owns NO state and NO side
// effects: the caller (ProjectColumnHeader — the flow's owner)
// composes its inputs from the library store's served tree and the
// matrix UI-state owner, and sends the answer through MatrixActions.
//
// THE VISIBLE WALK (D-324 reading 1) mirrors the grid's `visibleRows`
// composition (MatrixGrid.vue) over the SERVED field shapes — the
// settled D-14 semantics: the search arm applies UI-004 (collapse
// ignored, the title contains the trimmed lower-cased query), the
// resting arm applies the collapse walk (an instruction is concealed
// iff any heading in its owner chain is collapsed — ALG-021's
// nearest-heading-above; the open stack pops on `level >=` and an
// instruction never mutates the stack — the grid's round-2 F1
// discipline), and the Show-hidden filter applies in BOTH arms (a
// hidden instruction is not part of the matrix while the toggle is
// off — D-14/LIB-005…007; the search bypasses collapse only, per
// UI-004's own sentence). TOKEN WORLD (ui.ts's identity note): the
// collapse set is matched by the heading's row id — the served world's
// token; the flow consuming this walk is reachable only in that world
// (the header carries the served projectId exactly then), so writers
// and readers always face the same serving layer.
//
// THE AFFECTED SET (D-324 reading 2) mirrors the backend's own bulk
// classification exactly (assignments.rs: the enable arm answers every
// existing pair into `already_assigned`; the disable arm skips
// Custom/Extend targets — "bulk work never touches a cell with custom
// text"): ASSIGN affects cells with NO assignment; CLEAR affects
// variant-backed cells (main or variant); a CUSTOM cell — replace or
// extend — is affected by NEITHER arm (MAIN-007, both items; the
// backend belt enforces it regardless). The send carries the AFFECTED
// ids only, in document order — the confirm count then equals the
// send's wire shape 1:1.
import type {
  AssignmentCell,
  LibraryHeadingRow,
  LibraryInstructionRow,
  LibraryTreeRow,
} from '../../stores/library/types'

/**
 * UI-010's literal threshold (spec's UI-010 row): "bulk actions on 10
 * or more assignments" confirm. The 9/10 boundary is pinned in
 * column-bulk.spec.ts and in the component battery.
 */
export const BULK_CONFIRM_THRESHOLD = 10

/** The column menu's two bulk items (floating.ts's `ColumnMenuAction`
 *  ids this flow routes). */
export type ColumnBulkAction = 'assign' | 'clear'

/** The ui-state facts the walk reads (plain values — the caller reads
 *  the owner's refs; the walk stays pure and table-testable). The
 *  project filter needs no member here: a concealed column's header is
 *  never rendered, so its menu cannot open and the flow is unreachable
 *  for it. */
export type ColumnBulkUiFacts = {
  /** The D-14 search query, as the owner holds it ('' inactive). */
  readonly searchQuery: string
  /** The D-14 Show-hidden toggle (false = hidden rows are not part of
   *  the matrix). */
  readonly showHidden: boolean
  /** The collapsed headings' row ids (the served world's token —
   *  reading 1). */
  readonly collapsedSectionIds: ReadonlySet<string>
}

/**
 * The instruction rows the column's bulk would present, in document
 * order. The served tree in, the served instruction rows out —
 * headings carry no cells (MAIN-001) and never ride a bulk.
 */
export function visibleColumnInstructions(
  rows: readonly LibraryTreeRow[],
  ui: ColumnBulkUiFacts,
): readonly LibraryInstructionRow[] {
  const query = ui.searchQuery.trim().toLowerCase()
  const searching = query !== ''
  const visible: LibraryInstructionRow[] = []
  // The open owner chain (ALG-021): headings only, strictly
  // level-increasing down the stack; every stack member is an
  // ancestor of the instruction at its position.
  const open: LibraryHeadingRow[] = []
  for (const row of rows) {
    if (row.kind === 'heading') {
      while (open.length > 0 && open[open.length - 1].level >= row.level) open.pop()
      open.push(row)
      continue
    }
    // The Show-hidden filter applies in both arms (reading 1): a
    // hidden instruction is not part of the matrix while the toggle
    // is off, searching or not.
    if (row.state === 'hidden' && !ui.showHidden) continue
    if (searching) {
      // UI-004: the collapse state is not consulted while searching.
      if (row.title.toLowerCase().includes(query)) visible.push(row)
      continue
    }
    // Resting arm: concealed iff any owner-chain heading is collapsed.
    const concealed = open.some((heading) => ui.collapsedSectionIds.has(heading.id))
    if (!concealed) visible.push(row)
  }
  return visible
}

/** One visible instruction row paired with its cell in the column. */
export type ColumnBulkCell = {
  readonly instructionId: string
  readonly cell: AssignmentCell
}

/**
 * The instruction ids the action would CHANGE, in the given order —
 * the send's ids and the confirmation's count in one derivation
 * (reading 2). The classification mirrors the backend's bulk arms:
 * assign takes `none` cells, clear takes `main`/`variant` cells, and
 * a custom cell (replace or extend) is excluded from BOTH (MAIN-007).
 */
export function bulkAffectedIds(
  cells: readonly ColumnBulkCell[],
  action: ColumnBulkAction,
): readonly string[] {
  const ids: string[] = []
  for (const { instructionId, cell } of cells) {
    if (cell.state === 'custom') continue
    const affected = action === 'assign' ? cell.state === 'none' : cell.state !== 'none'
    if (affected) ids.push(instructionId)
  }
  return ids
}
