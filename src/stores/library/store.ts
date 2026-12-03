// The library and assignments store (T-154; the variant commands
// joined in T-193, the editor's save commands in T-192, the delete in
// T-194, the History panel's reads and the restore in T-195, the
// create command in T-185, the row's hide/restore in T-182, the
// heading trio in T-196, the level commands in T-197, the move in
// T-198): the library tree, its inline variants and labels, and the
// command calls — `library_get`, `assignment_set`,
// `assignment_set_custom`, `assignments_bulk`, `variant_create`,
// `variant_set_main`, `variant_delete`, `instruction_update`,
// `variant_update`, `instruction_create`, `instruction_hide`,
// `instruction_restore`, `heading_create`, `heading_update` (rename,
// change_level, shift_branch), `heading_delete`, `items_move`,
// `revisions_list`, `revision_get`, `variant_restore` (§7.10).
//
// One store for both domains, on purpose: `library_get`'s inline
// `project_labels` ARE the assignments' read side, so one read
// populates the tree, the variants and the matrix alike, and every
// write folds into that one state.
//
// The boundary rules (the 2026-11-26 architecture review, binding per
// T-153's precedent):
// - The store serves ONLY view-models (src/stores/library/types.ts);
//   the wire → view-model mapping lives in ./mappers (pure, table-
//   tested) and nothing raw crosses out of here.
// - Identity is the row id everywhere — `byId`, the matrix keys, the
//   fold — never a display name (R3; the seed's name-keyed matrix
//   stays the demo's data model).
// - No demo field is fabricated: the cell carries no per-assignment
//   `dirty` (the wire serves none; DB-021's verdict lives on the
//   project column) and the heading rows carry no stamps (nothing
//   renders them; a rendering card widens the type and the mapper
//   together — the instruction row's stamps landed that way with
//   T-444's adoption, D-403).
//
// NO events seam: the §7.10 events belong to other domains —
// `state://dirty` to the sync store (T-155), `state://project-
// availability` to the projects store (T-153). The library and its
// assignments change only through THIS store's own write commands (a
// single-user app: the UI is the only writer), so there is nothing to
// subscribe to and nothing to buffer mid-load; the load machinery is
// the generation gate alone (overlapping reads: only the newest
// generation installs).
//
// Write posture: the single-cell commands return the record as it
// stands after the command — the store folds it back into the tree
// through `labelFromRecord` (the chip facts from the projects store's
// columns, the insert position from their order); a fold is newer
// than any snapshot an in-flight read can carry, so it bumps the
// generation and the read's install skips. When the fold cannot
// place the label — the projects store does not hold the project (cold,
// or archived since: a write to an archived project succeeds on the
// wire and never labels, DB-014) — the store falls back to a gated
// reload: the read is the truth, and the read's labels are already
// correct in both cases. The bulk command names no records (its answer
// is a count plus the already-assigned pairs), so its state update is
// a gated reload outright, and its answer crosses back MAPPED
// (./mappers `toBulkWriteResult`) — nothing raw crosses out of here
// except the §7.10 error envelope itself (D-272's sanctioned
// exception, rendered by the error surface).
//
// Failure posture (T-153's): a failed read keeps the last good tree
// and records the §7.10 envelope for the region's error surface
// (UI-011's presentation is the consuming card's); a rejection that is
// not an envelope is outside the wire contract (a wiring bug) and
// marks the failure without pretending to be presentable. A refused
// write returns the outcome to the caller — the interaction-scoped
// error presentation is the calling card's — and touches no state.

import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { ipc } from '../../ipc'
import type { AppErrorWire } from '../../ipc'
import type {
  AssignmentRecordWire,
  BulkAssignmentResultWire,
  CustomTextModeWire,
  HeadingRecordWire,
  LibraryGetResultWire,
  MoveTarget,
  VariantRecordWire,
  VariantSource,
} from '../../ipc/contract'
import { useProjectsStore } from '../projects/store'
import {
  cellFromLabel,
  insertLabelIndex,
  labelFromRecord,
  toBulkWriteResult,
  toRevisionRows,
  toRevisionSnapshot,
  toTreeRow,
  toTreeRows,
  variantRowFromRecord,
} from './mappers'
import { NONE_CELL } from './types'
import type {
  AssignmentCell,
  AssignmentCellMatrix,
  BulkWriteResult,
  LibraryInstructionRow,
  LibraryRevisionRow,
  LibraryTreeRow,
  LibraryVariantRow,
  ProjectLabel,
  RevisionSnapshot,
} from './types'

/**
 * Is this rejection the §7.10 envelope the contract promises? The
 * discriminative fields all must hold — an envelope without its params
 * record is not one either (a future AppErrorAlert consumer would
 * render `params` as undefined). (Private copy of T-153's guard: the
 * shared extraction awaits its own card — the two stores must not
 * import each other for a helper.)
 */
function asAppErrorWire(value: unknown): AppErrorWire | null {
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

/** A write command's outcome, as the calling card consumes it. */
export type WriteOutcome =
  { readonly ok: true } | { readonly ok: false; readonly error: AppErrorWire | null }

/**
 * The bulk write's outcome carries the command's own answer, mapped to
 * the view-model (the changed count and the untouched id pairs — the
 * raw wire shape stays inside the store, ./mappers).
 */
export type BulkWriteOutcome =
  | { readonly ok: true; readonly result: BulkWriteResult }
  | { readonly ok: false; readonly error: AppErrorWire | null }

/**
 * The variant-create outcome carries the created row's id — the
 * identity the caller selects by (R5: the editor's selection is the
 * id, never an index; the deliberate move to the new variant comes
 * from the answer, not from a position).
 */
export type VariantCreateOutcome =
  | { readonly ok: true; readonly variantId: string }
  | { readonly ok: false; readonly error: AppErrorWire | null }

/**
 * The History list's read outcome (T-195): the summaries mapped to the
 * panel's view-model rows (the entity names resolved against the tree
 * — ./mappers `toRevisionRows`), or the §7.10 envelope. Nothing is
 * held in state: the list is a per-opening read, the panel owns its
 * fetch lifecycle.
 */
export type RevisionsOutcome =
  | { readonly ok: true; readonly revisions: readonly LibraryRevisionRow[] }
  | { readonly ok: false; readonly error: AppErrorWire | null }

/**
 * The version view's read outcome (T-195): the §9.8 snapshot parsed
 * into its two shapes, or the §7.10 envelope. Nothing is held in
 * state — the snapshot cache is the panel's (a revision row is
 * immutable, so the cache never goes stale).
 */
export type RevisionSnapshotOutcome =
  | { readonly ok: true; readonly snapshot: RevisionSnapshot }
  | { readonly ok: false; readonly error: AppErrorWire | null }

/** The library store: call `useLibraryStore()` inside a Pinia scope. */
export const useLibraryStore = defineStore('library', () => {
  /** The served tree, in wire order (§7.3's position order). */
  const rows = ref<readonly LibraryTreeRow[]>([])
  /** The D-14 number: the hidden instructions the answer reports —
   * never recounted client-side (§7.10's command note). */
  const hiddenCount = ref(0)
  /** A load() call has settled (successfully or not). */
  const loaded = ref(false)
  /** The failed read's §7.10 envelope, when the contract held. */
  const loadError = ref<AppErrorWire | null>(null)
  /** A read failed — set even when the rejection was not an envelope. */
  const loadFailed = ref(false)
  /**
   * The failed matrix write's §7.10 envelope, when the contract held —
   * the `loadError` twin for the matrix write family (D-439; the
   * projects store's D-360 twin idiom verbatim). The RECORDING lives at
   * the family's send boundary, not in these functions: the matrix's
   * sends travel the ONE actions object (and the bulk flow's own
   * store-direct send), each recording send clears the ref at its
   * start and records the contract-holding envelope on its refusal arm
   * — the surface is the grid's region alert (D-398's AppErrorAlert,
   * D-439). The editor/creation/history dialogs' sends never record
   * here (their refusals arise while the window stands and each
   * dialog presents its own), so a dialog-served refusal cannot
   * surface twice. A non-envelope rejection records nothing (a wiring
   * bug — the loadError posture).
   */
  const writeError = ref<AppErrorWire | null>(null)
  /**
   * The read generations, for overlap: only the newest in-flight
   * `load` performs the aftermath (install, flags, the write-path
   * reloads) — an earlier settler must not bury a newer read's
   * install. No buffer: this domain has no events to interleave. The
   * counter also serves the WRITE side: a committed write bumps it
   * (`supersedeInFlightReads`), because the fold is newer than any
   * snapshot an in-flight read can carry — a read that took its
   * picture before the write must not install over the fold.
   */
  let loadGeneration = 0

  /**
   * A tree-changing write invalidates every in-flight read: its
   * snapshot is pre-write (or mid-write), so installing it would
   * revert the fold. The next read re-trues the state anyway. The
   * wire's own no-ops (a content-identical record, a clear of an
   * already-absent cell) change no stored fact, so their bump — where
   * the code still takes one — is harmless: the superseded read's
   * content equals the state it would bury.
   */
  function supersedeInFlightReads(): void {
    loadGeneration++
  }

  /** O(1) id lookup over the tree rows (the identity rule). */
  const byId = computed(() => new Map(rows.value.map((row) => [row.id, row])))

  /**
   * The assignments matrix, derived from the rows' labels (the stored
   * fact) through `cellFromLabel` — SPARSE: a cell exists only where
   * an assignment stands; `cellFor` answers `NONE_CELL` for every
   * other pair (the seed's sparse-table posture, id-keyed).
   */
  const matrix = computed<AssignmentCellMatrix>(() => {
    const out: Record<string, Record<string, AssignmentCell>> = {}
    for (const row of rows.value) {
      if (row.kind !== 'instruction') continue
      const cells: Record<string, AssignmentCell> = {}
      for (const label of row.labels) {
        cells[label.projectId] = cellFromLabel(label, row.variants)
      }
      out[row.id] = cells
    }
    return out
  })

  /** This pair's cell — `NONE_CELL` where no assignment stands. */
  function cellFor(instructionId: string, projectId: string): AssignmentCell {
    return matrix.value[instructionId]?.[projectId] ?? NONE_CELL
  }

  /**
   * Loads the tree through `library_get` — the WIDENED read (the
   * matrix is the library surface and the D-14 "Show hidden" toggle is
   * the UI's filter over the rows' `state`; the answer's `hidden_count`
   * rides along, scope-independent). A failure keeps the previous tree
   * and records the error. A mapper throw is a contract bug: it
   * propagates loudly, never disguised as a read failure.
   */
  async function load(): Promise<void> {
    const generation = ++loadGeneration
    let answer: LibraryGetResultWire
    try {
      answer = await ipc.commands.libraryGet(true)
    } catch (caught: unknown) {
      if (generation === loadGeneration) {
        loadError.value = asAppErrorWire(caught)
        loadFailed.value = true
        loaded.value = true
      }
      return
    }
    if (generation !== loadGeneration) return
    rows.value = toTreeRows(answer.tree)
    hiddenCount.value = answer.hidden_count
    loadError.value = null
    loadFailed.value = false
    loaded.value = true
  }

  /**
   * Folds one write's record into the tree (the stored fact): the
   * record maps back into the label fact (`labelFromRecord`), the
   * chip facts come from the projects store's columns, and the label
   * upserts into its instruction row at the projects' column order.
   * A `null` record (the command cleared the row) removes the label —
   * an already-absent one is a settled no-op.
   *
   * Returns false when the fold could not place the label — the
   * projects store does not hold the project (not loaded, or archived
   * since: the write succeeded on the wire and never labels, DB-014)
   * — and the caller reloads instead of guessing. An instruction the
   * tree does not hold is the same stale-tree case. A mapper throw is
   * a contract bug and propagates.
   */
  function foldAssignmentRecord(
    record: AssignmentRecordWire | null,
    projectId: string,
    instructionId: string,
  ): boolean {
    const projects = useProjectsStore()
    const instruction = byId.value.get(instructionId)
    if (instruction === undefined || instruction.kind !== 'instruction') return false
    const existing = instruction.labels
    const without = existing.filter((label) => label.projectId !== projectId)
    if (record === null) {
      if (without.length === existing.length) return true
      supersedeInFlightReads()
      replaceLabels(instructionId, without)
      return true
    }
    const chip = projects.byId.get(record.project_id)
    if (chip === undefined) return false
    const label = labelFromRecord(record, chip)
    const index = insertLabelIndex(without, projectId, (id) =>
      projects.columns.findIndex((column) => column.id === id),
    )
    const next = [...without]
    next.splice(index, 0, label)
    supersedeInFlightReads()
    replaceLabels(instructionId, next)
    return true
  }

  /** Rebuilds one instruction row's labels (immutably — the rows ref
   * is replaced, never mutated in place). */
  function replaceLabels(instructionId: string, labels: readonly ProjectLabel[]): void {
    rows.value = rows.value.map((row) =>
      row.id === instructionId && row.kind === 'instruction' ? { ...row, labels } : row,
    )
  }

  /**
   * Rebuilds one instruction row's variant list (immutably, like
   * `replaceLabels`) and keeps the served count in step — the wire's
   * `variant_count` equals the active list's length on every read
   * (T-154's view-model note), so the fold must not let them drift.
   */
  function replaceVariants(instructionId: string, variants: readonly LibraryVariantRow[]): void {
    rows.value = rows.value.map((row) =>
      row.id === instructionId && row.kind === 'instruction'
        ? { ...row, variants, variantCount: variants.length }
        : row,
    )
  }

  /**
   * Folds a `variant_create` record into the tree: the new row appends
   * to its instruction's active list. The record serves no emptiness
   * flag (the family's record shape — only `variant_get` answers
   * `is_empty`), so the flag derives from wire-served facts alone, no
   * oracle fork (D-290 reading 7): the `empty` arm stores `''` —
   * trivially empty; the `copy_main` arm copies the main's CURRENT
   * stored content inside the command's own transaction (D-189 reading
   * 2), so the copied verdict is the main row's own wire flag — this
   * store being the only writer (the D-277 no-events reasoning) keeps
   * the tree's flag true for that content.
   *
   * Returns false when the fold cannot place the row — the tree does
   * not hold the instruction, or the copy arm finds no main row — and
   * the caller reloads instead of guessing (the read is the truth).
   * Through the command contract the arm is unreachable (the command
   * refuses an unknown instruction and a main-less instruction before
   * any write); it is the stale-tree case's defensive shape.
   */
  function foldCreatedVariant(
    instructionId: string,
    record: VariantRecordWire,
    source: VariantSource,
  ): boolean {
    const instruction = byId.value.get(instructionId)
    if (instruction === undefined || instruction.kind !== 'instruction') return false
    let isEmpty: boolean
    if (source === 'empty') {
      isEmpty = true
    } else {
      const main = instruction.variants.find((variant) => variant.isMain)
      if (main === undefined) return false
      isEmpty = main.isEmpty
    }
    supersedeInFlightReads()
    replaceVariants(instructionId, [...instruction.variants, variantRowFromRecord(record, isEmpty)])
    return true
  }

  /**
   * Folds a `variant_set_main` record: DB-010 keeps exactly one active
   * main, so the promoted row's siblings of the same instruction all
   * demote — the tree holds ACTIVE variants only, making "every other
   * row" exact. The wire's own no-op (re-promoting the current main)
   * answers the same record shape, so one fold serves both arms
   * idempotently. A variant id no tree row holds cannot be placed —
   * false, and the caller reloads.
   */
  function foldPromotedVariant(record: VariantRecordWire): boolean {
    const instruction = rows.value.find(
      (row): row is LibraryInstructionRow =>
        row.kind === 'instruction' && row.variants.some((variant) => variant.id === record.id),
    )
    if (instruction === undefined) return false
    supersedeInFlightReads()
    replaceVariants(
      instruction.id,
      instruction.variants.map((variant) =>
        variant.id === record.id ? { ...variant, isMain: true } : { ...variant, isMain: false },
      ),
    )
    return true
  }

  /**
   * Folds an id command's answer row into the tree (the `library_get`
   * row form, D-283 — one shape for all three id commands: the
   * rename's T-192 fold, the hide and the restore's T-182 folds): the
   * row replaces its old self AT ITS POSITION (the wire order is the
   * §7.3 position order; the answer carries no position, the tree
   * holds the order) with every inline fact re-derived through the
   * one served-tree mapping — the trimmed title, the state, the
   * variants, the labels. The row's state flip moves the SERVED
   * hidden count by exactly the flip (D-334's count fold): +1 hide,
   * −1 restore, 0 on a no-op record (the wire answers the unchanged
   * row) and on the state-preserving rename — the record's own delta,
   * never a client recount of the row list (D-321's law); the next
   * read re-trues the number like every fold. An id the tree does not
   * hold cannot be placed — false, and the caller reloads (the
   * stale-tree case's defensive shape, the create folds' posture).
   */
  function foldInstructionRow(
    record: Awaited<ReturnType<typeof ipc.commands.instructionUpdate>>,
  ): boolean {
    const index = rows.value.findIndex((row) => row.id === record.id)
    if (index === -1) return false
    supersedeInFlightReads()
    const previous = rows.value[index]
    if (previous.kind === 'instruction') {
      const wasHidden = previous.state === 'hidden'
      const nowHidden = record.state === 'hidden'
      if (wasHidden !== nowHidden) hiddenCount.value += nowHidden ? 1 : -1
    }
    const next = [...rows.value]
    // The answer row is the instruction entry itself (no `kind` — the
    // tree item union carries the discriminator); one tagged spread
    // puts it through the one served-tree mapping.
    next[index] = toTreeRow({ kind: 'instruction', ...record })
    rows.value = next
    return true
  }

  /**
   * Folds a `variant_update` record's served facts into the tree: the
   * row's name and main flag map from the record (the family answers
   * its own records, D-283's triage). The record serves no emptiness
   * flag, so the row's `isEmpty` rides through unchanged here — the
   * caller re-trues it from the wire's own verdict right after
   * (D-290 reading 7's forward obligation, D-296 reading 7). A
   * variant id no tree row holds cannot be placed — false, and the
   * caller reloads.
   */
  function foldUpdatedVariant(record: VariantRecordWire): boolean {
    const instruction = rows.value.find(
      (row): row is LibraryInstructionRow =>
        row.kind === 'instruction' && row.variants.some((variant) => variant.id === record.id),
    )
    if (instruction === undefined) return false
    supersedeInFlightReads()
    replaceVariants(
      instruction.id,
      instruction.variants.map((variant) =>
        variant.id === record.id ? variantRowFromRecord(record, variant.isEmpty) : variant,
      ),
    )
    return true
  }

  /**
   * Re-trues one variant row's `isEmpty` from the wire's own verdict
   * (`variant_get`'s `is_empty` — the backend oracle's answer, never a
   * client-side derivation: the lifted mirror carries a recorded
   * disagreement with the backend on one built-form edge, and a fold
   * that baked it into the tree would be the exact stale-flag bug
   * D-290's obligation exists to prevent). A variant id no tree row
   * holds is the stale-tree case — nothing to place, the caller's
   * fallback already covered it.
   */
  function foldVariantFlag(id: string, isEmpty: boolean): void {
    const instruction = rows.value.find(
      (row): row is LibraryInstructionRow =>
        row.kind === 'instruction' && row.variants.some((variant) => variant.id === id),
    )
    if (instruction === undefined) return
    supersedeInFlightReads()
    replaceVariants(
      instruction.id,
      instruction.variants.map((variant) =>
        variant.id === id ? { ...variant, isEmpty } : variant,
      ),
    )
  }

  /**
   * Folds a `variant_delete` record (T-194, D-299 reading 6): the
   * deleted row leaves the tree with the served count kept in step,
   * and the moved assignments follow — every label naming the deleted
   * variant (a plain target or an extend cell's base, DB-012 moves
   * both) re-points to the SURVIVING main (LIB-023/D-125-C3's
   * null-replacement default; the chip facts are unchanged, so no
   * record mapping is needed). A `variant`-mode label becomes a main
   * target through the existing `cellFromLabel` derivation; an
   * `extend` label keeps its mode and supplement with the base
   * re-pointed (MAIN-034's "the base moves, the supplement stays").
   *
   * The fallback arms — no instruction row holds the record's id, no
   * surviving main stands (a deleted-main record the UI can only meet
   * stale: the disabled button and the command's own refusal keep it
   * unreachable live), or a no-op record for an id the tree already
   * dropped — return false, and the caller reloads (the read is the
   * truth, the folds' defensive shape).
   */
  function foldDeletedVariant(record: VariantRecordWire): boolean {
    const instruction = rows.value.find(
      (row): row is LibraryInstructionRow =>
        row.kind === 'instruction' && row.variants.some((variant) => variant.id === record.id),
    )
    if (instruction === undefined) return false
    const main = instruction.variants.find((variant) => variant.isMain && variant.id !== record.id)
    if (main === undefined) return false
    supersedeInFlightReads()
    const variants = instruction.variants.filter((variant) => variant.id !== record.id)
    const labels = instruction.labels.map((label) =>
      label.variantId === record.id ? { ...label, variantId: main.id } : label,
    )
    // The two halves of one row replacement, composed through the
    // house helpers (round-1 review): both rebuild the row immutably.
    replaceVariants(instruction.id, variants)
    replaceLabels(instruction.id, labels)
    return true
  }

  /**
   * `assignment_set` (§7.10): assign the main variant (`variantId`
   * null), a named variant, or clear the cell (`enabled` false). On
   * success the returned record folds into the tree — or a gated
   * reload repairs the state when the fold cannot place the label.
   * A refusal returns the envelope to the caller and touches nothing.
   */
  async function setAssignment(
    projectId: string,
    instructionId: string,
    enabled: boolean,
    variantId: string | null,
  ): Promise<WriteOutcome> {
    let record: AssignmentRecordWire | null
    try {
      record = await ipc.commands.assignmentSet(projectId, instructionId, enabled, variantId)
    } catch (caught: unknown) {
      return { ok: false, error: asAppErrorWire(caught) }
    }
    if (!foldAssignmentRecord(record, projectId, instructionId)) await load()
    return { ok: true }
  }

  /**
   * `assignment_set_custom` (§7.10, D-203): per-project text in the
   * cell's mode (`replace` the default, `extend` MAIN-034's); clearing
   * (`content` null) assigns the main variant back (MAIN-007). The
   * write/update/fold posture is `setAssignment`'s.
   */
  async function setAssignmentCustom(
    projectId: string,
    instructionId: string,
    content: string | null,
    mode: CustomTextModeWire | null,
  ): Promise<WriteOutcome> {
    let record: AssignmentRecordWire | null
    try {
      record = await ipc.commands.assignmentSetCustom(projectId, instructionId, content, mode)
    } catch (caught: unknown) {
      return { ok: false, error: asAppErrorWire(caught) }
    }
    if (!foldAssignmentRecord(record, projectId, instructionId)) await load()
    return { ok: true }
  }

  /**
   * `assignments_bulk` (§7.10): one call over the selection's rows and
   * columns. The answer names no records — only a count and the
   * untouched pairs — so the state update is a gated reload (the read
   * is the truth; the reload's own generation bump supersedes any
   * in-flight read too); the command's answer rides back MAPPED (the
   * raw wire shape stays inside the store) for the caller's feedback
   * (LOG-001's bulk story is the backend's journal, not the UI's).
   */
  async function assignmentsBulk(
    instructionIds: readonly string[],
    projectIds: readonly string[],
    enabled: boolean,
    variantId: string | null,
  ): Promise<BulkWriteOutcome> {
    let result: BulkAssignmentResultWire
    try {
      result = await ipc.commands.assignmentsBulk(
        [...instructionIds],
        [...projectIds],
        enabled,
        variantId,
      )
    } catch (caught: unknown) {
      return { ok: false, error: asAppErrorWire(caught) }
    }
    await load()
    return { ok: true, result: toBulkWriteResult(result) }
  }

  /**
   * `variant_create` (§7.10, LIB-017…022): a new variant of the
   * instruction — a copy of the main's current text or empty — under
   * the caller's §6.9 name (the editor's first-free "Variant N"). The
   * record folds into the tree (or a gated reload repairs a fold that
   * cannot place the row); the outcome carries the created row's id —
   * the identity the editor selects by (R5). A refusal returns the
   * envelope to the caller and touches nothing.
   */
  async function createVariant(
    instructionId: string,
    name: string,
    source: VariantSource,
  ): Promise<VariantCreateOutcome> {
    let record: VariantRecordWire
    try {
      record = await ipc.commands.variantCreate(instructionId, name, source)
    } catch (caught: unknown) {
      return { ok: false, error: asAppErrorWire(caught) }
    }
    if (!foldCreatedVariant(instructionId, record, source)) await load()
    return { ok: true, variantId: record.id }
  }

  /**
   * `variant_set_main` (§7.10, LIB-036): the demote-and-promote keeps
   * exactly one active main (DB-010); the fold maps the flags from the
   * record. The command's LIB-036 refusal — promoting a variant whose
   * normalized text is empty, the defensive surface behind the
   * editor's disabled star — returns the envelope and touches nothing.
   */
  async function setVariantMain(id: string): Promise<WriteOutcome> {
    let record: VariantRecordWire
    try {
      record = await ipc.commands.variantSetMain(id)
    } catch (caught: unknown) {
      return { ok: false, error: asAppErrorWire(caught) }
    }
    if (!foldPromotedVariant(record)) await load()
    return { ok: true }
  }

  /**
   * `instruction_update` (§7.10, the rename; the editor's Save, T-192):
   * the answered row folds into the tree at its position (D-283's row
   * answer). The command's verified no-op (the same name after
   * trimming, D-188) answers the unchanged row — folding it is
   * harmless and keeps one shape for both arms. A refusal returns the
   * envelope to the caller (the field it names is the caller's mapping,
   * D-296 reading 3) and touches nothing.
   */
  async function updateInstruction(id: string, name: string): Promise<WriteOutcome> {
    let record: Awaited<ReturnType<typeof ipc.commands.instructionUpdate>>
    try {
      record = await ipc.commands.instructionUpdate(id, name)
    } catch (caught: unknown) {
      return { ok: false, error: asAppErrorWire(caught) }
    }
    if (!foldInstructionRow(record)) await load()
    return { ok: true }
  }

  /**
   * `instruction_hide` (§7.10, LIB-005/DB-013, D-188; the row's hide
   * send, T-182/D-334): the answered row (the `library_get` form in
   * its NEW `hidden` state — the REAL contract, bindings.ts:237,
   * T-379/D-283's ruling) folds into the tree at its position through
   * `foldInstructionRow`, whose state fold moves the served hidden
   * count by +1. The command's verified no-op (a repeated hide,
   * D-188: nothing written, nothing restamped) answers the unchanged
   * row — folding it is harmless and keeps one shape for both arms
   * (the `updateInstruction` posture). A refusal — an unknown id, a
   * heading id (the typed `E_VALIDATION` naming `id`) — returns the
   * envelope to the caller and touches nothing.
   */
  async function hideInstruction(id: string): Promise<WriteOutcome> {
    let record: Awaited<ReturnType<typeof ipc.commands.instructionHide>>
    try {
      record = await ipc.commands.instructionHide(id)
    } catch (caught: unknown) {
      return { ok: false, error: asAppErrorWire(caught) }
    }
    if (!foldInstructionRow(record)) await load()
    return { ok: true }
  }

  /**
   * `instruction_restore` (§7.10, LIB-005…007/012, D-188; the row's
   * direct restore send — MAIN-013's own sentence names no
   * confirmation, D-334's reading): the answered row (the
   * `library_get` form back in `active`, labels riding again) folds
   * through `foldInstructionRow` — the served hidden count moves by
   * −1. The verified no-op folds harmlessly (the hide's posture); the
   * refusals return the envelope and touch nothing: the
   * restore-into-taken-name arm (§7.10 — a visible NOCASE twin took
   * the name while the row was hidden; the typed `E_VALIDATION`
   * naming `name`, class-only — the stored title never travels,
   * SEC-008) and the unknown id (naming `id`).
   */
  async function restoreInstruction(id: string): Promise<WriteOutcome> {
    let record: Awaited<ReturnType<typeof ipc.commands.instructionRestore>>
    try {
      record = await ipc.commands.instructionRestore(id)
    } catch (caught: unknown) {
      return { ok: false, error: asAppErrorWire(caught) }
    }
    if (!foldInstructionRow(record)) await load()
    return { ok: true }
  }

  /**
   * `variant_update` (§7.10, T-088; the editor's Save, T-192): the
   * patch semantics are the caller's dirty gates — a `null` field is
   * never sent, so an unchanged field is never re-validated. The
   * record's served facts fold first (name, main flag), then the row's
   * `isEmpty` re-trues from the wire's own verdict — the record serves
   * no flag (D-290 reading 7's forward obligation, landed here: the
   * create folds' inherited verdicts stay true to the stored bytes
   * because the update fold re-derives nothing and re-reads the
   * oracle's answer instead), and the read is a local row fetch. A
   * failed flag read or an unfoldable row falls back to the gated
   * reload (the read is the truth). A refusal returns the envelope to
   * the caller and touches nothing.
   */
  async function updateVariant(
    id: string,
    name: string | null,
    content: string | null,
  ): Promise<WriteOutcome> {
    let record: VariantRecordWire
    try {
      record = await ipc.commands.variantUpdate(id, name, content)
    } catch (caught: unknown) {
      return { ok: false, error: asAppErrorWire(caught) }
    }
    if (!foldUpdatedVariant(record)) {
      await load()
      return { ok: true }
    }
    try {
      const answer = await ipc.commands.variantGet(id)
      foldVariantFlag(id, answer.is_empty)
    } catch {
      // The flag read refused (a busy database, a stale id since the
      // write): the tree's flag may be stale — the gated reload is the
      // truth, as for an unfoldable fold.
      await load()
    }
    return { ok: true }
  }

  /**
   * `variant_delete` (§7.10, LIB-023…025; the editor's confirmed
   * delete, T-194): soft-deletes the variant and moves its assignments
   * to the instruction's main variant in the command's own one
   * transaction. The UI always sends the `null` replacement — the
   * LIB-023/D-125-C3 default (D-125's C2 ruling removed the
   * successor-picker surface; the main is the spec's own destination,
   * DB-012; D-299 reading 1). The record folds into the tree — the row
   * leaves, the labels re-point (or a gated reload repairs a fold that
   * cannot place the row). The command's defensive refusals behind the
   * disabled button — the LIB-025 last-active-variant refusal and the
   * deleted-main-needs-successor shape — return the envelope to the
   * caller and touch nothing.
   */
  async function deleteVariant(id: string): Promise<WriteOutcome> {
    let record: VariantRecordWire
    try {
      record = await ipc.commands.variantDelete(id, null)
    } catch (caught: unknown) {
      return { ok: false, error: asAppErrorWire(caught) }
    }
    if (!foldDeletedVariant(record)) await load()
    return { ok: true }
  }

  /**
   * `instruction_create` (§7.10, LIB-002/S3; the create dialog's save,
   * T-185/D-309 reading 5): creates the instruction with its `Main`
   * variant (LIB-002's pair — the dialog always produces it) and
   * places it at the section `section` names — a heading row id; the
   * row lands at that section's END (D-188: the same target an
   * instruction dropped on a heading gets, LIB-032). `null` is the
   * root arm: the dialog sends it only through its disabled select
   * (no headings — the whole table is root, so the instruction lands
   * at the table end; D-188's reading). The command answers the
   * MINIMAL receipt (the created pair's ids and the position — the
   * payload precedent), so the state update is the GATED RELOAD
   * outright, no fold: the receipt names no title, no variant facts
   * and no labels, and a fold would have to fabricate the stored
   * title's trim and the text's CRLF fold client-side — the D-303
   * reading 6 posture, the read is the truth (the reload's own
   * generation bump supersedes any in-flight read, the
   * `assignmentsBulk` precedent). The receipt's ids have no consumer
   * here (the window closes on success; the tree refresh is the
   * reload's), so the outcome is the plain `WriteOutcome`. A refusal
   * — the §6.9 name/text rules, the DB-016 marker line, a section
   * that names no row or an instruction — returns the envelope to the
   * caller (the field mapping is the calling card's, D-309 reading 4)
   * and touches nothing.
   */
  async function createInstruction(
    name: string,
    text: string,
    section: string | null,
  ): Promise<WriteOutcome> {
    try {
      await ipc.commands.instructionCreate(name, text, section)
    } catch (caught: unknown) {
      return { ok: false, error: asAppErrorWire(caught) }
    }
    await load()
    return { ok: true }
  }

  /**
   * Folds a `heading_update` record's served fact into the tree
   * (T-196, D-341 reading 5 — the rename arm's fold): the record's
   * stored (trimmed) title replaces the row's title AT ITS POSITION
   * (the wire order is the §7.3 position order; the answer carries no
   * position, the tree holds the order — the `foldInstructionRow`
   * posture). The rename arm mutates the title alone, so the row's
   * level and its served LIB-032 skip facts ride through untouched —
   * a fold that re-derived or dropped them would corrupt the row's
   * rendering facts (the D-199 wire-served pair, never recomputed).
   * A heading id the tree does not hold cannot be placed — false, and
   * the caller reloads (the stale-tree case's defensive shape, the
   * create folds' posture).
   */
  function foldRenamedHeading(record: HeadingRecordWire): boolean {
    const index = rows.value.findIndex((row) => row.id === record.id)
    if (index === -1) return false
    const previous = rows.value[index]
    if (previous === undefined || previous.kind !== 'heading') return false
    supersedeInFlightReads()
    const next = [...rows.value]
    next[index] = { ...previous, title: record.title }
    rows.value = next
    return true
  }

  /**
   * `heading_create` (§7.10, LIB-030/031; the heading dialog's save,
   * T-196/D-341 reading 5): creates the heading — a root (`parent`
   * null) appends at the table end, a child appends at the end of the
   * parent's ALG-060 branch. The record answers the heading as
   * stored, but the state update is the GATED RELOAD outright, no
   * fold: the record serves no LIB-032 skip facts (`level_skipped`/
   * `from_level` are the read-side gap report's, D-199) and a fold
   * would have to fabricate them client-side — the D-303 reading 6
   * posture, `createInstruction`'s twin (the reload's own generation
   * bump supersedes any in-flight read). A refusal — the §6.9 name
   * rule, a level outside 2–6, a parent that names no heading row —
   * returns the envelope to the caller (the calling dialog maps it)
   * and touches nothing.
   */
  async function createHeading(
    name: string,
    level: number,
    parent: string | null,
  ): Promise<WriteOutcome> {
    try {
      await ipc.commands.headingCreate(name, level, parent)
    } catch (caught: unknown) {
      return { ok: false, error: asAppErrorWire(caught) }
    }
    await load()
    return { ok: true }
  }

  /**
   * `heading_update`'s rename arm (§7.10, LIB-030/031; the heading
   * dialog's rename save, T-196/D-341 reading 5): the answered record
   * folds into the tree through `foldRenamedHeading` — the stored
   * (trimmed) title at the row's position, the level and skip facts
   * untouched (D-283's family ruling: `heading_update` answers its
   * own record). The command's verified no-op (the same name after
   * trimming, D-188) answers the unchanged record — folding it is
   * harmless and keeps one shape for both arms. A refusal (the §6.9
   * name rule, an unknown id) returns the envelope to the caller and
   * touches nothing.
   */
  async function renameHeading(id: string, name: string): Promise<WriteOutcome> {
    let record: HeadingRecordWire
    try {
      record = await ipc.commands.headingUpdate(id, { mode: 'rename', value: name })
    } catch (caught: unknown) {
      return { ok: false, error: asAppErrorWire(caught) }
    }
    if (!foldRenamedHeading(record)) await load()
    return { ok: true }
  }

  /**
   * `heading_update`'s change_level arm (§7.10, LIB-032; the row's
   * "Change level" buttons, T-197): sets ONE heading's level — the
   * value the row computed (its level ± 1; the disable computeds
   * keep it inside 2–6, the backend's E_VALIDATION the defensive
   * backstop for stale data). The state update is the GATED RELOAD
   * outright, NO fold: the record answers the changed heading alone,
   * but a level move can turn the LIB-032 skip facts
   * (`level_skipped`/`from_level`, D-199) on OTHER rows — the read
   * side's gap report — and a fold would leave them stale (the
   * createHeading posture: a fold would fabricate them). The
   * command's verified no-op (the same level) reloads harmlessly —
   * the read converges on the same tree. A refusal (a level outside
   * 2–6, an unknown id) returns the envelope to the caller and
   * touches nothing.
   */
  async function changeHeadingLevel(id: string, level: number): Promise<WriteOutcome> {
    try {
      await ipc.commands.headingUpdate(id, { mode: 'change_level', value: level })
    } catch (caught: unknown) {
      return { ok: false, error: asAppErrorWire(caught) }
    }
    await load()
    return { ok: true }
  }

  /**
   * `heading_update`'s shift_branch arm (§7.10, ALG-062; the row's
   * "Shift branch level ±1" buttons, T-197): shifts EVERY heading of
   * the heading's ALG-060 branch by the closed delta — all-or-nothing
   * on the wire (the whole operation is refused when any new level
   * would leave 2–6). Same shape as `changeHeadingLevel`: the gated
   * RELOAD outright, no fold — every branch heading's level moves and
   * the neighbors' skip facts re-serve only from the read (the
   * createHeading posture). A refusal — the whole-branch 2–6 rule
   * (the row's branch-bounds disable's defensive surface), a delta
   * outside −1|+1, an unknown id — returns the envelope and touches
   * nothing.
   */
  async function shiftHeadingBranch(id: string, delta: -1 | 1): Promise<WriteOutcome> {
    try {
      await ipc.commands.headingUpdate(id, { mode: 'shift_branch', value: delta })
    } catch (caught: unknown) {
      return { ok: false, error: asAppErrorWire(caught) }
    }
    await load()
    return { ok: true }
  }

  /**
   * `heading_delete` (§7.10, LIB-033; the confirmed delete, T-196):
   * physically deletes the heading — the section's instructions stay
   * in place and become part of the previous section (§6.4; a root's
   * non-empty section is the LIB-037 refusal on the wire, the
   * disabled button's defensive surface, T-360/D-231). The command
   * answers nothing, so the state update is the GATED RELOAD outright
   * (the `assignmentsBulk` precedent); the reload's own generation
   * bump supersedes any in-flight read. A refusal — the LIB-037
   * non-empty root, an unknown id — returns the envelope to the
   * caller and touches nothing.
   */
  async function deleteHeading(id: string): Promise<WriteOutcome> {
    try {
      await ipc.commands.headingDelete(id)
    } catch (caught: unknown) {
      return { ok: false, error: asAppErrorWire(caught) }
    }
    await load()
    return { ok: true }
  }

  /**
   * `items_move` (§7.10, ALG-060/061; the library rows' drag, T-198,
   * D-398 reading 5): moves one instruction or a whole heading branch
   * to the semantic drop target — the REAL contract (bindings.ts,
   * T-330/D-191): `after_item` (the original-list gap right after the
   * named row), `into_heading` (a heading's section end; a moved
   * branch also aligns its root to the target heading's level + 1) or
   * `root` (the first root position; a moved branch aligns to level
   * 2). The core resolves the gap inside its own transaction — the
   * frontend never sends positions — and runs the ALG-062 whole-branch
   * level alignment before any write. The command answers nothing
   * (the `headingDelete` shape), so the state update is the GATED
   * RELOAD outright: a move re-serves order, levels and the LIB-032
   * skip facts, none of which a fold could carry (the
   * `changeHeadingLevel` posture). The identity move (a no-op drop)
   * writes and journals nothing on the wire; the reload converges on
   * the same tree. A refusal — the ALG-060 self-range, the ALG-062
   * 2–6 rule, an unknown id or target — returns the envelope to the
   * caller (the grid's alert shows it, D-398 reading 4) and touches
   * nothing.
   */
  async function moveItems(id: string, target: MoveTarget): Promise<WriteOutcome> {
    try {
      await ipc.commands.itemsMove(id, target)
    } catch (caught: unknown) {
      return { ok: false, error: asAppErrorWire(caught) }
    }
    await load()
    return { ok: true }
  }

  /**
   * `revisions_list` (§7.10, the History panel's list, T-195/D-303
   * reading 2): the instruction's versions plus every variant's —
   * including soft-deleted variants — newest first, mapped to the
   * panel's view-model rows (./mappers `toRevisionRows`), the entity
   * names resolved against the CURRENT tree (an active variant its
   * name, a deleted one `null` + `entityDeleted` — the panel fills the
   * name from the snapshot). Nothing is held in state: the panel owns
   * its fetch lifecycle (the D-187 posture — per-surface content never
   * enters the store). A heading id is the typed refusal (a heading
   * has no version history, LIB-026/6.2) and an unknown id the typed
   * `E_VALIDATION` — both return the envelope, the caller's surface.
   */
  async function loadRevisions(instructionId: string): Promise<RevisionsOutcome> {
    let summaries: Awaited<ReturnType<typeof ipc.commands.revisionsList>>
    try {
      summaries = await ipc.commands.revisionsList(instructionId)
    } catch (caught: unknown) {
      return { ok: false, error: asAppErrorWire(caught) }
    }
    const row = byId.value.get(instructionId)
    const instruction = row?.kind === 'instruction' ? row : undefined
    return { ok: true, revisions: toRevisionRows(summaries, instruction) }
  }

  /**
   * `revision_get` (§7.10, the version view's read, T-195/D-303
   * reading 4): the one full revision row, its §9.8 canonical snapshot
   * JSON parsed and discriminated (./mappers `toRevisionSnapshot` —
   * instruction `{ name, state }`, variant `{ name, text }`; any shape
   * drift is contract corruption and throws). The panel caches per
   * revision id; the store holds nothing.
   */
  async function loadRevision(id: string): Promise<RevisionSnapshotOutcome> {
    let record: Awaited<ReturnType<typeof ipc.commands.revisionGet>>
    try {
      record = await ipc.commands.revisionGet(id)
    } catch (caught: unknown) {
      return { ok: false, error: asAppErrorWire(caught) }
    }
    return { ok: true, snapshot: toRevisionSnapshot(record) }
  }

  /**
   * `variant_restore` (§7.10, LIB-026/027; the History panel's Restore
   * variant, T-195): brings a soft-deleted variant back. The state
   * update is the GATED RELOAD outright, no client fold (D-303
   * reading 6): the record serves no position and the served tree
   * keeps a returning variant at its original position (soft-deleted
   * rows stay in the served order, filtered at read time), so an
   * append fold would disagree with the very next read — the read is
   * the truth (the `assignmentsBulk` precedent), the variant count
   * follows from the re-read, and the row returns without its old
   * main flag (the record's own fact; DB-010 keeps exactly one main).
   * The command's refusals — the name an active twin took while the
   * variant was deleted (the `E_VALIDATION` naming `variant_name`),
   * the unknown id — return the envelope to the caller and touch
   * nothing. Restoring an already-active variant is the verified
   * no-op: the reload converges on the same tree.
   */
  async function restoreVariant(id: string): Promise<WriteOutcome> {
    try {
      await ipc.commands.variantRestore(id)
    } catch (caught: unknown) {
      return { ok: false, error: asAppErrorWire(caught) }
    }
    await load()
    return { ok: true }
  }

  return {
    rows,
    hiddenCount,
    loaded,
    loadError,
    loadFailed,
    writeError,
    byId,
    matrix,
    cellFor,
    load,
    setAssignment,
    setAssignmentCustom,
    assignmentsBulk,
    createVariant,
    setVariantMain,
    deleteVariant,
    updateInstruction,
    hideInstruction,
    restoreInstruction,
    updateVariant,
    createInstruction,
    createHeading,
    renameHeading,
    deleteHeading,
    changeHeadingLevel,
    shiftHeadingBranch,
    moveItems,
    loadRevisions,
    loadRevision,
    restoreVariant,
  }
})
