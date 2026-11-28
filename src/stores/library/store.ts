// The library and assignments store (T-154): the library tree, its
// inline variants and labels, and the Assignments-section command
// calls — `library_get`, `assignment_set`, `assignment_set_custom`,
// `assignments_bulk` (§7.10).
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
//   project column) and the tree rows carry no stamps (nothing renders
//   them; a rendering card widens the type and the mapper together).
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
  LibraryGetResultWire,
} from '../../ipc/contract'
import { useProjectsStore } from '../projects/store'
import {
  cellFromLabel,
  insertLabelIndex,
  labelFromRecord,
  toBulkWriteResult,
  toTreeRows,
} from './mappers'
import { NONE_CELL } from './types'
import type {
  AssignmentCell,
  AssignmentCellMatrix,
  BulkWriteResult,
  LibraryTreeRow,
  ProjectLabel,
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

  return {
    rows,
    hiddenCount,
    loaded,
    loadError,
    loadFailed,
    byId,
    matrix,
    cellFor,
    load,
    setAssignment,
    setAssignmentCustom,
    assignmentsBulk,
  }
})
