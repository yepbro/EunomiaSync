// The matrix's ONE typed actions object (T-153, the 2026-11-26
// architecture review's ruling): the actions of the three matrix
// regions — cell, row, header — travel down as a single provided
// object, never as per-row/per-frame emit chains. App.vue creates it
// once (createMatrixActions) and provides it through the typed
// `matrixActionsKey`; descendants inject with injectMatrixActions().
//
// THIS CARD LANDS THE SHAPE, NOT THE BEHAVIORS: every method is a
// throwing stub, and its behavior card replaces the stub in the same
// change that first calls it. The throw is the contract — a call that
// reaches a stub is a wiring bug and must be loud (the app-dialogs.ts
// idiom), not an inert click that looks landed. The doc comment of each
// section names the surfaces and specs the behaviors implement.
//
// Identity: actions address rows and columns by ID (the DB-002 row id),
// never by a display name — the same rule the projects store obeys.
// Where today's skeleton components still pass names (the seed's demo
// model), the adopting cards map to ids when the domain stores land
// (T-154…T-156) — the signatures here are the target contract.
//
// Ordering note: the stub bodies deliberately carry no card numbers —
// card slots move; DECISIONS.md and the doc comments below carry the
// durable references (specs, dialogs, rulings).

import { inject, type InjectionKey } from 'vue'

/** Which way a column moves (PRJ-019/020: the menu pair and dragging). */
export type ColumnMoveDirection = 'left' | 'right'

/** The cell's actions: assignment changes and the per-cell windows. */
export interface MatrixCellActions {
  /** Opens the cell's variant popover (MAIN-032: the read-only "eye"). */
  openVariants(instructionId: string, projectId: string): void
  /** Assigns the variant to the cell (§7.10 `assignment_set`). */
  assignVariant(instructionId: string, projectId: string, variantId: string): void
  /** Removes the cell's assignment (back to none). */
  removeAssignment(instructionId: string, projectId: string): void
  /** Opens the per-project custom editor (MAIN-007/MAIN-034; the
   * app-level `library.editor` dialog's custom mode). */
  openCustomEditor(instructionId: string, projectId: string): void
  /** Drops the per-project custom text (MAIN-007: the main variant
   * assignment returns). */
  clearCustomText(instructionId: string, projectId: string): void
}

/** The row's actions: the instruction's own surfaces and the bulk entry. */
export interface MatrixRowActions {
  /** Opens the instruction editor (§7.3 LIB-002; the `library.editor`
   * dialog's instruction mode). */
  openEditor(instructionId: string): void
  /** Conceals the instruction (LIB-005…007; §7.10 `instruction_hide`). */
  hide(instructionId: string): void
  /** Brings a concealed instruction back (§7.10 `instruction_restore`). */
  restore(instructionId: string): void
  /** Opens "Assign to projects…" for the row (§7.4, scenario S6). */
  assignToProjects(instructionId: string): void
}

/** The header's actions: the column's own surfaces, D-09's pair included. */
export interface MatrixHeaderActions {
  /** Opens the project settings (PRJ-008…012; the `projects.settings`
   * dialog behind the pencil). */
  openSettings(projectId: string): void
  /** Opens the file preview (MAIN-033; the `projects.preview` surface
   * over `project_build_preview` + `markdown_preview`). */
  previewFile(projectId: string): void
  /** "Assign all visible" (§7.4, the "⋮" menu's item). */
  assignAllVisible(projectId: string): void
  /** "Clear column" (§7.4, the "⋮" menu's item). */
  clearColumn(projectId: string): void
  /** Moves the column (PRJ-019/020: `projects_reorder`). */
  move(projectId: string, direction: ColumnMoveDirection): void
  /** "Locate…" — the D-09 action for an unavailable project (a new path
   * with the `.git` check; `project_relink`). */
  locate(projectId: string): void
  /** Archives the project (D-09's other action; `project_archive`). */
  archive(projectId: string): void
}

/** The one actions object the matrix travels down through. */
export interface MatrixActions {
  readonly cell: MatrixCellActions
  readonly row: MatrixRowActions
  readonly header: MatrixHeaderActions
}

/** The typed InjectionKey the owner travels down through. */
export const matrixActionsKey: InjectionKey<MatrixActions> = Symbol('eunomia.matrix-actions')

/** The stub body: the shape exists, the behavior does not — say so, loudly. */
function stub(action: string): never {
  throw new Error(
    `MatrixActions.${action} is an unwired shape stub — its behavior card owns the implementation`,
  )
}

/**
 * Creates the actions owner — App.vue's job, exactly once. Every method
 * throws until its behavior card lands (see the module notes).
 */
export function createMatrixActions(): MatrixActions {
  return {
    cell: {
      openVariants: () => stub('cell.openVariants'),
      assignVariant: () => stub('cell.assignVariant'),
      removeAssignment: () => stub('cell.removeAssignment'),
      openCustomEditor: () => stub('cell.openCustomEditor'),
      clearCustomText: () => stub('cell.clearCustomText'),
    },
    row: {
      openEditor: () => stub('row.openEditor'),
      hide: () => stub('row.hide'),
      restore: () => stub('row.restore'),
      assignToProjects: () => stub('row.assignToProjects'),
    },
    header: {
      openSettings: () => stub('header.openSettings'),
      previewFile: () => stub('header.previewFile'),
      assignAllVisible: () => stub('header.assignAllVisible'),
      clearColumn: () => stub('header.clearColumn'),
      move: () => stub('header.move'),
      locate: () => stub('header.locate'),
      archive: () => stub('header.archive'),
    },
  }
}

/**
 * Injects the actions owner (created once in App.vue). A call outside
 * the provider scope is a wiring bug — it throws rather than returning
 * a silent second owner.
 */
export function injectMatrixActions(): MatrixActions {
  const actions = inject(matrixActionsKey)
  if (actions === undefined) {
    throw new Error('injectMatrixActions() called outside the App-level matrix actions provider')
  }
  return actions
}
