// The matrix's ONE typed actions object (T-153, the 2026-11-26
// architecture review's ruling): the actions of the three matrix
// regions — cell, row, header — travel down as a single provided
// object, never as per-row/per-frame emit chains. App.vue creates it
// once (createMatrixActions) and provides it through the typed
// `matrixActionsKey`; descendants inject with injectMatrixActions().
//
// THIS CARD LANDED THE SHAPE, THE BEHAVIORS FOLLOW THEIR CARDS: every
// method is a throwing stub until its behavior card replaces the stub
// in the same change that first calls it — the cell toggle's pair
// (`assignVariant`/`removeAssignment`) went live with T-173 (D-314),
// the header bulk pair (`assignAllVisible`/`clearColumn`) with T-184
// (D-324), the row hide/restore pair (`hide`/`restore`) with T-182
// (D-334), the heading delete (`heading.deleteHeading`) with T-196
// (D-341), the heading level commands (`heading.changeLevel`/
// `heading.shiftBranch`) with T-197, the cell custom pair
// (`openCustomEditor`/`clearCustomText`) with T-188 (D-355), the
// header's D-09 pair (`locate`/`archive`) with T-177 (D-360), the
// header's column-order pair (`move`/`moveTo`) with T-179 (D-366),
// the header's preview entry (`header.previewFile`) with T-478, the
// row's editor entry (`row.openEditor`) with T-187, and the
// rows' drag move pair (`row.move`/`heading.move` — `items_move`
// behind both) with T-198 (D-398).
// The throw is the contract — a call that reaches a stub is a wiring
// bug and must be loud (the app-dialogs.ts idiom), not an inert click
// that looks landed. The doc comment of each section names the
// surfaces and specs the behaviors implement.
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
import { useLibraryStore, type WriteOutcome } from '../library/store'
import { useProjectsStore } from '../projects/store'
import { reorderedActiveIds, type ColumnDropSide } from '../projects/reorder'
import { fireAndForget } from '../../lib/fire-and-forget'
import type { MoveTarget } from '../../ipc/contract'
import type { Dialogs } from '../../components/ui/useDialogs'
import type { AppDialogs } from '../../components/ui/app-dialogs'

/**
 * The dialogs owner the app-level windows open through — the ONE
 * member the actions need (`open`): App.vue passes its own instance,
 * and `cell.openCustomEditor` addresses the `library.editor` kind
 * through it (T-188). Optional so the owner still CREATES bare (the
 * shape contract's bare-mount posture, the lazy-store idiom): a call
 * reaching the editor action without one is a wiring bug and throws.
 */
type MatrixDialogOpener = Pick<Dialogs<AppDialogs>, 'open'>

/**
 * The shell's settings-opening seam (T-511, the pencil's arm): reads
 * the served row and opens the `projects.settings` window on the
 * mapped facts. The behavior lives at the shell beside the payload
 * producer it mirrors — App.vue's own add-flow opener
 * (`useAddProjectFlow({ openSettings })` dependency posture) — and the
 * payload mapper stays beside the payload model it produces
 * (settings-facts.ts): the components tree imports stores, never the
 * reverse for values. Optional like the dialogs owner (the owner still
 * CREATES bare); a call reaching the action without one throws — the
 * loudness rule.
 */
export interface MatrixSettingsOpener {
  open(projectId: string): void
}

/** Which way a column moves (PRJ-019/020: the menu pair and dragging). */
export type ColumnMoveDirection = 'left' | 'right'

/** The cell's actions: assignment changes and the per-cell windows. */
export interface MatrixCellActions {
  /** Opens the cell's variant popover (MAIN-032: the read-only "eye"). */
  openVariants(instructionId: string, projectId: string): void
  /**
   * Assigns the variant to the cell (§7.10 `assignment_set`, T-173).
   * A `null` variantId is the wire's OWN active-main selector —
   * MAIN-001's click-assign; the backend resolves the instruction's
   * current active main inside its own transaction (DB-010 keeps
   * exactly one), so no caller picks a main id that could go stale
   * between render and click. A string names one variant — the
   * variant picker's send. Answers the settled send (Promise<void>)
   * so a caller can latch reads until the write is out; ignoring it
   * is the fire-and-forget posture.
   */
  assignVariant(instructionId: string, projectId: string, variantId: string | null): Promise<void>
  /**
   * Removes the cell's assignment (back to none) — §7.10
   * `assignment_set` with `enabled: false` (the wire removes the row;
   * it refuses a variant id on a disable, so the send carries null).
   * On a custom/extend cell that removal DELETES the cell's stored
   * per-project text — UI-010's confirmed flow only; the cell's
   * toggle deliberately refuses those arms. Answers the settled send.
   */
  removeAssignment(instructionId: string, projectId: string): Promise<void>
  /**
   * Opens the per-project custom editor (MAIN-007/MAIN-034; T-188,
   * D-355 reading 3; the mode pair T-357's): the app-level
   * `library.editor` dialog's custom mode. The payload builds from
   * the ids — the project name from the projects store (identity by
   * id; a missing column is a loud wiring bug), no `customText` (the
   * store serves no custom text — the dialog's own opening derives
   * the cell's stored mode and base variant from the label through
   * the same instruction id, D-268's served pair, and fetches the
   * base copy itself). Live through the dialogs owner
   * `createMatrixActions` takes (App.vue passes its own); a call
   * reaching the action without the owner throws — the loudness rule,
   * never an inert click. The open is fire-and-forget: the dialog
   * owns its save flow (the custom Send carries the
   * `assignment_set_custom` itself, mode included).
   */
  openCustomEditor(instructionId: string, projectId: string): void
  /**
   * Drops the per-project custom text (MAIN-007: the main variant
   * assignment returns; T-188, D-355 reading 3) — §7.10
   * `assignment_set_custom` with `content` null (the wire's own
   * clear arm; it assigns the ACTIVE main inside its own transaction
   * — not the extend cell's base). The caller is the cell fragment's
   * confirmed confirmation (the D-334 posture: the caller derives —
   * and asks — this SENDS, the ids the ask-time snapshot). Answers
   * the settled send (Promise<void>); a wire refusal never rejects
   * (the store answers WriteOutcome — the matrix family's quiet
   * posture, D-314 P2-5) and records for the grid's region alert (D-439).
   */
  clearCustomText(instructionId: string, projectId: string): Promise<void>
}

/** The row's actions: the instruction's own surfaces and the bulk entry. */
export interface MatrixRowActions {
  /** Opens the instruction editor (§7.3 LIB-002; the `library.editor`
   * dialog's instruction mode). */
  openEditor(instructionId: string): void
  /**
   * Conceals the instruction (LIB-005…007; §7.10 `instruction_hide`;
   * T-182/D-334). The CONFIRMATION lives at the row fragment (the
   * flow's owner — the T-184 posture: the caller derives and asks,
   * this SENDS); the confirmed result lands here. Answers the settled
   * send (Promise<void>); a wire refusal never rejects (the store
   * answers WriteOutcome — the matrix family's quiet posture, D-314
   * P2-5) and records for the grid's region alert (D-439).
   */
  hide(instructionId: string): Promise<void>
  /**
   * Brings a concealed instruction back (§7.10 `instruction_restore`;
   * T-182/D-334) — DIRECT, no confirmation (MAIN-013's own sentence;
   * the dialog exists on the hide arm alone). Answers the settled
   * send (Promise<void>); the restore-into-taken-name refusal (§7.10,
   * the typed `E_VALIDATION` naming `name`) never rejects — the row
   * stays hidden (the quiet store posture) and the refusal records
   * for the grid's region alert (D-439).
   */
  restore(instructionId: string): Promise<void>
  /** Opens "Assign to projects…" for the row (§7.4, scenario S6). */
  assignToProjects(instructionId: string): void
  /**
   * Moves the instruction to a semantic drop target (§7.10
   * `items_move`, LIB-003/032; T-198, D-398 reading 5): the drag's
   * `after_item` arm — the row the instruction was dropped on —
   * planned pre-send by row-drag.ts (the drop's seat; the backend's
   * E_VALIDATION the stale-data backstop). The one deliberate
   * deviation from the family's fire-and-forget posture: the answer
   * is the full WriteOutcome, because the CALLER shows the refusal —
   * the grid's AppErrorAlert (the AC's "the out-of-2–6 refusal is
   * shown"; this arm can still meet a stale-data envelope from the
   * wire). The store reloads on success (the move re-serves order).
   * SINCE D-439 this is no longer the family's ONLY surfaced refusal:
   * the other matrix writes record theirs into the store's
   * `writeError` for the SAME region alert — this pair stays
   * caller-shown (recording would carry the envelope into two arms
   * with different lifecycles). SINCE T-495/D-441 the keyboard move
   * dispatch (row-move.ts, wired by the grid) is the send's SECOND
   * consumer — the same full-outcome posture, the refusal shown
   * through the same alert state.
   */
  move(instructionId: string, target: MoveTarget): Promise<WriteOutcome>
}

/**
 * The heading row's actions (T-196, D-341 reading 1): the LIB-030/031/
 * 033/037 lifecycle's row-owned send. The add and rename arms send
 * through the heading dialog itself (the library dialog is its own
 * controller — the CreateInstructionDialog posture, T-185/D-309);
 * the delete arm sends HERE, on the row's confirmed result — the
 * D-334 posture (the confirmation stays a presentational void-payload
 * window, the row snapshots the ask-time id and this SENDS).
 */
export interface MatrixHeadingActions {
  /**
   * Deletes one heading (§7.10 `heading_delete`, LIB-033; T-196).
   * The caller is the row fragment's confirmed confirmation: the id
   * is the ASK-TIME snapshot (confirm-what-you-saw — the header's
   * pendingBulk posture). Answers the settled send (Promise<void>);
   * a wire refusal never rejects (the store answers WriteOutcome —
   * the matrix family's quiet posture, D-314 P2-5) and records for
   * the grid's region alert (D-439). The backend's LIB-037 refusal (a
   * non-empty root, T-360/D-231) is the disabled trash button's
   * defensive surface — a live caller meets it only stale.
   */
  deleteHeading(headingId: string): Promise<void>
  /**
   * Changes ONE heading's level (§7.10 `heading_update`'s
   * `change_level` operation, LIB-032; T-197). `level` is the NEW
   * markdown level, 2–6 — the row's disable computeds keep every
   * enabled call inside it, and the backend's E_VALIDATION is the
   * defensive backstop for stale data. A DIRECT send — no
   * confirmation (NFR-021's own rename/move class: the section
   * record and its items survive, only the level value moves).
   * Answers the settled send (Promise<void>); a wire refusal never
   * rejects (the store answers WriteOutcome — the quiet posture,
   * D-314 P2-5).
   */
  changeLevel(headingId: string, level: number): Promise<void>
  /**
   * Shifts the levels of the heading's WHOLE ALG-060 branch by one
   * (§7.10 `heading_update`'s `shift_branch` operation, ALG-062;
   * T-197). `delta` is the closed −1|+1 (the spec's own shape — the
   * row offers exactly these arms). Same direct, quiet posture as
   * `changeLevel`; the row derives the boundary disable from the
   * branch's depth bounds BEFORE the call (the D-341 reading-2
   * posture), so a live caller meets the backend's whole-branch
   * E_VALIDATION only stale.
   */
  shiftBranch(headingId: string, delta: -1 | 1): Promise<void>
  /**
   * Moves the heading's WHOLE ALG-060 branch to a semantic drop
   * target (§7.10 `items_move`, LIB-032/034, MAIN-018/019; T-198,
   * D-398 reading 5): the drag's `into_heading` (the last child of
   * the target — the wire aligns every branch level to the target
   * level + 1 through ALG-062) and `root` (the first root section —
   * aligned to level 2) arms, planned pre-send by row-drag.ts (the
   * ALG-060 self-range block and the ALG-062 2–6 bounds are the
   * caller's seat; the backend's E_VALIDATION the stale-data
   * backstop). The same WriteOutcome-answer deviation as `row.move`:
   * the caller shows the refusal (the grid's AppErrorAlert). The
   * store reloads on success — the move re-serves order, levels and
   * the LIB-032 skip facts.
   */
  move(headingId: string, target: MoveTarget): Promise<WriteOutcome>
}

/** The header's actions: the column's own surfaces, D-09's pair included. */
export interface MatrixHeaderActions {
  /** Opens the project settings (PRJ-008…012; the `projects.settings`
   * dialog behind the pencil). */
  openSettings(projectId: string): void
  /** Opens the file preview (MAIN-033; the `projects.preview` surface
   * over `project_build_preview` + `markdown_preview`). */
  previewFile(projectId: string): void
  /**
   * "Assign all visible" (§7.4, the "⋮" menu's item; T-184). Sends
   * `assignments_bulk` for the column: the MAIN variant (the wire's
   * own null active-main selector — the backend resolves EACH
   * instruction's current main in the bulk's one transaction; this
   * surface never sends a variant id, which the wire refuses for a
   * multi-row bulk) onto every id in `instructionIds`. The caller
   * (the column header's flow) derives the ids as the AFFECTED cells —
   * unassigned, custom-free (MAIN-007; the backend belt skips custom
   * and already-assigned pairs into `already_assigned` regardless) —
   * so the confirmed count equals the send. The ids parameter rides
   * the signature because the action has no component context to
   * derive the ui state — the caller derives, this SENDS (D-324
   * reading 5; the cell pair's sender shape). Answers the settled
   * send (Promise<void>); a wire refusal never rejects (the store
   * answers WriteOutcome — the matrix family's quiet posture, D-314
   * P2-5) and records for the grid's region alert (D-439).
   */
  assignAllVisible(projectId: string, instructionIds: readonly string[]): Promise<void>
  /**
   * "Clear column" (§7.4, the "⋮" menu's item; T-184). Sends
   * `assignments_bulk` with enabled false over the column: the
   * variant-backed cells in `instructionIds` return to none. Cells
   * with custom text are NEVER in the ids — MAIN-007's exclusion is
   * the caller's derivation (the backend belt still refuses to touch
   * them) — their removal is UI-010's confirmed custom-delete flow
   * only. The same caller-derives/action-sends shape as the assign
   * arm (D-324 reading 5). Answers the settled send.
   */
  clearColumn(projectId: string, instructionIds: readonly string[]): Promise<void>
  /**
   * "Move left / Move right" (§7.1 PRJ-019/020's menu pair, the drag's
   * keyboard alternative; T-179, D-366 readings 1–3): moves the column
   * one slot over the PROJECTS STORE's active list — the only order
   * the write addresses (the grid's filtered view is never consulted;
   * D-366 reading 1). The new complete list derives through
   * ./reorder `reorderedActiveIds` in ./projects — the boundary arms
   * (the first column's left, the last column's right, a
   * single-column list's both) and a stale id answer null, and
   * NOTHING sends (refusal-inert by derivation). Fire-and-forget
   * (void): the store answers WriteOutcome, a committed write
   * reloads, a refusal records the envelope for the region alert —
   * the quiet posture, D-314 P2-5; no latch (reading 3: the wire is
   * idempotent, a re-fire composes from the then-current store).
   */
  move(projectId: string, direction: ColumnMoveDirection): void
  /**
   * The drag's placement (PRJ-019/020's dragging arm; T-179, D-366
   * reading 2 — the conscious widening, the D-324 reading-5 posture):
   * the column with `projectId` inserts immediately `side` the column
   * with `targetProjectId` — the pointer half of the target decides
   * (column-drag.ts computes it; no dead zone on the
   * immediate-neighbor drop). The same derivation, no-op arms and
   * quiet posture as `move`; the drop site passes the ids and the
   * side (the drag carries ids, never indices — D-366 reading 5),
   * this composes and sends.
   */
  moveTo(projectId: string, targetProjectId: string, side: ColumnDropSide): void
  /**
   * "Locate…" — D-09's action for an unavailable project (T-177,
   * D-360 reading 3): picks a new folder (`dialog_pick_folder` — the
   * cancel answers null and sends nothing) and sends `project_relink`
   * with the picked path verbatim (the SEC-003 session gate, the
   * `.git` root resolution and the DB-015 collision check are the
   * backend's, D-208's gate order). Answers the settled flow
   * (Promise<void>); a refused pick or a wire refusal never rejects —
   * the projects store answers WriteOutcome and records the envelope
   * for the region alert (the projects family's error idiom), the
   * quiet posture at the matrix layer.
   */
  locate(projectId: string): Promise<void>
  /**
   * Archives the project (D-09's other action; §7.10
   * `project_archive`; T-177, D-360 reading 2). The UI-010
   * typed-name confirmation lives at the header fragment (the D-334
   * posture: the caller derives — and asks — this SENDS, the id the
   * ask-time snapshot); the confirmed result lands here. Answers the
   * settled send (Promise<void>); a wire refusal never rejects (the
   * store answers WriteOutcome and records the envelope for the
   * region alert — the quiet posture, D-314 P2-5).
   */
  archive(projectId: string): Promise<void>
}

/** The one actions object the matrix travels down through. */
export interface MatrixActions {
  readonly cell: MatrixCellActions
  readonly row: MatrixRowActions
  readonly heading: MatrixHeadingActions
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
 * The matrix write family's recording send (D-439): the store's quiet
 * posture is untouched — the send still answers WriteOutcome (folds
 * nothing on a refusal, never rejects) — and the DISPLAY fact is kept:
 * the family's region ref clears at the attempt's start (the D-360
 * rule — the previous attempt's error stops showing the moment the
 * user asks again) and a contract-holding envelope records on the
 * refusal arm. The surface is the grid's region alert (D-398's
 * AppErrorAlert, D-439). A non-envelope rejection records nothing (a
 * wiring bug, the loadError posture). Answers settled (Promise<void>)
 * — every caller's latch contract unchanged.
 */
async function recordForRegion(send: Promise<WriteOutcome>): Promise<void> {
  const store = useLibraryStore()
  store.writeError = null
  const outcome = await send
  if (!outcome.ok && outcome.error !== null) store.writeError = outcome.error
}

/**
 * Creates the actions owner — App.vue's job, exactly once. Every method
 * is live or throws: the main-variant toggle's pair (T-173) sends the
 * store's `setAssignment` right away (MAIN-011), the header bulk pair
 * (T-184) sends `assignments_bulk` for one column, the row's
 * hide/restore pair (T-182) sends `instruction_hide`/`instruction_restore`
 * through the store's folds, the heading's confirmed delete (T-196)
 * sends `heading_delete`, the heading's level commands (T-197) send
 * `heading_update`'s change_level/shift_branch operations, the cell's
 * custom pair (T-188) opens the app-level editor dialog and sends
 * `assignment_set_custom`'s clear arm, the header's D-09 pair (T-177)
 * runs the Locate flow (pick → `project_relink`) and the confirmed
 * `project_archive` send, and the header's column-order pair (T-179)
 * composes the complete active list and sends `projects_reorder`, and
 * the row's editor entry (T-187) opens the `library.editor` dialog's
 * instruction mode, and the header's preview entry (T-478) opens the
 * `projects.preview` window over the served id; since T-511 the
 * header's pencil entry delegates to the shell's settings opener (the
 * factory's second parameter — App.vue reads the served row and opens
 * the window on the mapped facts, the twin of its own add-flow
 * opener); the remaining unwired shapes' behavior cards own them (see
 * the module notes).
 */
export function createMatrixActions(
  dialogs?: MatrixDialogOpener,
  settings?: MatrixSettingsOpener,
): MatrixActions {
  return {
    cell: {
      openVariants: () => stub('cell.openVariants'),
      // The main-variant toggle's send (T-173, D-314 readings 1–2):
      // assignment_set right away — enabled with the wire's null = the
      // active main, or the removal (enabled false, variantId null —
      // the wire refuses a variant on a disable). The store resolves
      // LAZILY (at fire time): creation stays possible outside a Pinia
      // scope — the shape contract's bare-mount posture. The send
      // answers settled (Promise<void>) so a caller can latch its
      // reads; setAssignment never REJECTS on a wire refusal (it
      // answers WriteOutcome) — a mapper or contract bug still
      // propagates loudly. The refusal RECORDS for the family's region
      // alert (D-439: the grid's AppErrorAlert over the store's
      // writeError) — the D-314 P2-5 quiet posture keeps its store
      // half (no fold, the row answer untouched) and lands its display
      // half.
      assignVariant: (instructionId, projectId, variantId) =>
        recordForRegion(useLibraryStore().setAssignment(projectId, instructionId, true, variantId)),
      removeAssignment: (instructionId, projectId) =>
        recordForRegion(useLibraryStore().setAssignment(projectId, instructionId, false, null)),
      // The per-project custom editor's entry (T-188, D-355 reading
      // 3; the mode pair T-357's): the app-level `library.editor`
      // dialog in its custom mode, payload built from the ids at fire
      // time — the project name from the projects store (a missing
      // column is a wiring bug, thrown), no `customText` (the store
      // serves no custom text, D-187; the dialog derives the cell's
      // stored mode and base variant from the label itself, T-357 —
      // the label's served mode/variant pair, D-268). The dialogs
      // owner resolves LAZILY (at fire time): creation stays possible
      // without one — the shape contract's bare-mount posture — and a
      // call reaching here without one is a loud wiring bug, never an
      // inert click. The open is fire-and-forget: the dialog owns its
      // save flow (the custom Save carries the `assignment_set_custom`
      // itself, the checked mode included).
      openCustomEditor: (instructionId, projectId) => {
        if (dialogs === undefined) {
          throw new Error('MatrixActions.cell.openCustomEditor outside the app dialogs provider')
        }
        const column = useProjectsStore().byId.get(projectId)
        if (column === undefined) {
          throw new Error('MatrixActions.cell.openCustomEditor: no project column has this id')
        }
        fireAndForget(
          dialogs.open('library.editor', {
            instructionId,
            projectId,
            mode: 'custom',
            projectName: column.name,
          }),
        )
      },
      // The custom text's confirmed deletion (T-188, MAIN-007,
      // D-355 reading 3): assignment_set_custom's clear arm right
      // away — content null assigns the ACTIVE main back inside the
      // wire's own transaction (not the extend cell's base). The
      // confirmation lives at the cell fragment (the D-334 posture:
      // the caller derives — and asks — this SENDS, the ids the
      // ask-time snapshot). The store resolves lazily at fire time;
      // the send answers settled (Promise<void>) and never REJECTS on
      // a wire refusal (the store answers WriteOutcome — the quiet
      // posture, D-314 P2-5): a stale pair or the no-active-main
      // refusal folds nothing and the cell stays as it was. The
      // refusal records for the grid's region alert (D-439) — this is
      // the MATRIX's confirmed-delete arm; the editor dialog's own
      // custom-save arm goes store-direct and stays dialog-owned.
      clearCustomText: (instructionId, projectId) =>
        recordForRegion(
          useLibraryStore().setAssignmentCustom(projectId, instructionId, null, null),
        ),
    },
    row: {
      // The row's editor entry (T-187, MAIN-006): the app-level
      // `library.editor` dialog in its instruction mode, payload built
      // from the id at fire time — the openCustomEditor's exact
      // posture (the dialogs owner resolves LAZILY: creation stays
      // possible without one — the shape contract's bare-mount
      // posture — and a call reaching here without one is a loud
      // wiring bug, never an inert click). The open is
      // fire-and-forget: the dialog owns its save flow (the empty
      // instruction is assignable — LIB-015 — the editor handles the
      // empty-main arm itself).
      openEditor: (instructionId) => {
        if (dialogs === undefined) {
          throw new Error('MatrixActions.row.openEditor outside the app dialogs provider')
        }
        fireAndForget(dialogs.open('library.editor', { instructionId, mode: 'instruction' }))
      },
      // The row's hide/restore sends (T-182, D-334): instruction_hide
      // and instruction_restore right away — the CONFIRMATION lives at
      // the row fragment (the flow's owner; the T-184 header posture:
      // the caller derives — and asks — this SENDS). The store
      // resolves lazily at fire time: creation stays possible outside
      // a Pinia scope (the shape contract's bare-mount posture). The
      // sends answer settled (Promise<void>) so a caller can latch its
      // reads; neither REJECTS on a wire refusal (the store answers
      // WriteOutcome) — the family's quiet posture (D-314 P2-5: the
      // restore-into-taken-name arm folds nothing and leaves the row
      // hidden) whose display half landed with D-439: the refusal
      // records for the grid's region alert. The restore is DIRECT by
      // the spec's own sentence (MAIN-013: "without confirmation") —
      // the dialog exists on the hide arm alone.
      hide: (instructionId) => recordForRegion(useLibraryStore().hideInstruction(instructionId)),
      restore: (instructionId) =>
        recordForRegion(useLibraryStore().restoreInstruction(instructionId)),
      // The row's move send (T-198, LIB-003/032, D-398 reading 5):
      // items_move right away — the drop's CONFIRMATION does not
      // exist (the drag gesture itself is the intent; a move keeps
      // every record, the rename/move class of NFR-021). The store
      // resolves lazily at fire time (the shape contract's bare-mount
      // posture) and answers the FULL WriteOutcome — the grid's drop
      // dispatch shows the refusal envelope (the AC's shown refusal;
      // the one deviation from the fire-and-forget family posture,
      // documented on the interface above).
      move: (instructionId, target) => useLibraryStore().moveItems(instructionId, target),
      assignToProjects: () => stub('row.assignToProjects'),
    },
    heading: {
      // The heading row's confirmed delete (T-196, D-341 reading 1):
      // heading_delete right away — the confirmation lives at the row
      // fragment (the T-149 owner rule; the D-334 posture: the caller
      // derives — and asks — this SENDS, the id the ask-time
      // snapshot). The store resolves lazily at fire time: creation
      // stays possible outside a Pinia scope (the shape contract's
      // bare-mount posture). The send answers settled (Promise<void>)
      // and never REJECTS on a wire refusal (the store answers
      // WriteOutcome — the quiet posture, D-314 P2-5): a stale id or
      // the LIB-037 refusal (the disabled button's defensive surface,
      // T-360/D-231) folds nothing and leaves the tree untouched; the
      // refusal records for the grid's region alert (D-439).
      deleteHeading: (headingId) => recordForRegion(useLibraryStore().deleteHeading(headingId)),
      // The level commands' direct sends (T-197, LIB-032/ALG-062):
      // heading_update's change_level/shift_branch operations right
      // away — no confirmation (NFR-021's rename/move class: the
      // section and its items survive). The store resolves lazily at
      // fire time; the sends answer settled (Promise<void>) and never
      // REJECT on a wire refusal (the quiet posture, D-314 P2-5): a
      // stale id or the 2–6 boundary refusal (the row's disable
      // computeds' defensive surface — a live caller meets it only
      // stale) folds nothing and the tree re-trues on the next read;
      // the refusal records for the grid's region alert (D-439).
      changeLevel: (headingId, level) =>
        recordForRegion(useLibraryStore().changeHeadingLevel(headingId, level)),
      shiftBranch: (headingId, delta) =>
        recordForRegion(useLibraryStore().shiftHeadingBranch(headingId, delta)),
      // The heading branch's move send (T-198, LIB-032/034,
      // MAIN-018/019, D-398 reading 5): items_move with the semantic
      // target — the wire resolves the insertion gap, moves the whole
      // ALG-060 branch and runs the ALG-062 alignment inside its own
      // transaction; the command answers nothing and the state update
      // is the store's gated reload. No confirmation (the drag is the
      // intent; a move keeps every record). The FULL WriteOutcome
      // answer — the grid shows the refusal (row.move's posture).
      move: (headingId, target) => useLibraryStore().moveItems(headingId, target),
    },
    header: {
      // The pencil's settings entry goes live (T-511, PRJ-008; D-304
      // reading 6's recorded follow-up — the caller card). The arm
      // delegates to the SHELL's settings opener (the factory's second
      // parameter): the read-and-open behavior belongs beside the
      // other payload producer it mirrors — App.vue's add-flow opener
      // (the useAddProjectFlow({ openSettings }) dependency posture) —
      // and the payload mapper (settingsFactsFromGet) stays beside the
      // payload model it produces (settings-facts.ts), the components
      // tree importing stores, never the reverse for values. A call
      // reaching the action without the opener throws — the loudness
      // rule, never an inert click.
      openSettings: (projectId) => {
        if (settings === undefined) {
          throw new Error('MatrixActions.header.openSettings outside the app settings opener')
        }
        settings.open(projectId)
      },
      // The file-preview seam lands (T-478, MAIN-033): the window is
      // the app registry's 'projects.preview' over the served id — the
      // id is the payload's whole fact (the window reads its own
      // preview, the self-contained posture). The opener arrives
      // through the factory's dialogs param (App.vue's own registry
      // owner); a call reaching the action without it throws — the
      // loudness rule, never an inert click. Fire-and-forget: the
      // window resolves itself on close, a refusal never leaves the
      // call site (the fetch happens inside the window).
      previewFile: (projectId) => {
        if (dialogs === undefined) {
          throw new Error('MatrixActions.header.previewFile outside the app dialogs provider')
        }
        fireAndForget(dialogs.open('projects.preview', { projectId }))
      },
      // The column bulk pair (T-184, D-324 readings 2 and 5): the
      // caller derives the affected ids (the visible, custom-free set
      // — MAIN-007), the action sends `assignments_bulk` for ONE
      // column. enabled true carries the wire's null = each
      // instruction's active main; false clears the variant-backed
      // cells (the backend belt skips custom pairs into
      // already_assigned). The store resolves lazily at fire time; a
      // refusal answers WriteOutcome and never rejects (the quiet
      // posture, reading 7) and records for the grid's region alert
      // (D-439).
      assignAllVisible: (projectId, instructionIds) =>
        recordForRegion(useLibraryStore().assignmentsBulk(instructionIds, [projectId], true, null)),
      clearColumn: (projectId, instructionIds) =>
        recordForRegion(
          useLibraryStore().assignmentsBulk(instructionIds, [projectId], false, null),
        ),
      // The column-order pair (T-179, D-366 readings 1–3): both
      // surfaces compose the COMPLETE active list through
      // reorderedActiveIds over the projects store's columns and send
      // `projects_reorder` — the boundary and stale-id arms answer
      // null and send nothing. The store resolves lazily at fire
      // time; a refusal answers WriteOutcome and never rejects (the
      // quiet posture), a committed write reloads (the read is the
      // truth — the order lands through the fresh read).
      move: (projectId, direction) => {
        const store = useProjectsStore()
        const ids = reorderedActiveIds(
          store.columns.map((column) => column.id),
          projectId,
          { kind: 'direction', direction },
        )
        if (ids === null) return
        fireAndForget(store.reorderProjects(ids))
      },
      moveTo: (projectId, targetProjectId, side) => {
        const store = useProjectsStore()
        const ids = reorderedActiveIds(
          store.columns.map((column) => column.id),
          projectId,
          { kind: 'to', targetProjectId, side },
        )
        if (ids === null) return
        fireAndForget(store.reorderProjects(ids))
      },
      // The D-09 pair (T-177, D-360 readings 3–4): locate is the add
      // flow's mirror at the actions layer — the pick first
      // (`dialog_pick_folder` through the store's seam, nothing sent on
      // the cancel null), then the `project_relink` send with the
      // picked path verbatim; archive is the CONFIRMED send (the UI-010
      // typed-name ask lives at the header fragment — the D-334
      // posture). The store resolves lazily at fire time (creation
      // stays possible outside a Pinia scope); a refused pick or a wire
      // refusal never rejects — the store answers WriteOutcome and
      // records the envelope for the region alert (the projects
      // family's idiom; the quiet posture, D-314 P2-5).
      locate: async (projectId) => {
        const picked = await useProjectsStore().pickProjectFolder()
        if (picked === null) return
        await useProjectsStore().relinkProject(projectId, picked)
      },
      archive: (projectId) =>
        useProjectsStore()
          .archiveProject(projectId)
          .then(() => undefined),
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
