// The wire → view-model mappers of the library and assignments domain
// (T-154, the boundary rule of the 2026-11-26 architecture review —
// R3's named mappings live here).
//
// PURE functions, one direction: a `library_get` wire answer (or one
// assignment record a write command returned) in, view-models out.
// The store serves ONLY these view-models — raw wire shapes never leak
// past this module, and no field the wire does not serve is fabricated
// here.
//
// The R3 mappings:
// - `cellFromLabel` — the READ side: one `library_get` label plus the
//   instruction's variant rows in, the cell state out. The mode (D-268)
//   names the shape; the named variant's `is_main` discriminates
//   `main` from `variant`; its `is_empty` flag carries the emptiness —
//   ALG-002's backend oracle, never re-derived from text here.
// - `labelFromRecord` — the WRITE side: the `AssignmentRecordWire` a
//   single-cell write returned, mapped back into the label fact the
//   tree row stores (one target discrimination, mirroring the read's).
//   The store folds it into the tree; the matrix recomputes through
//   `cellFromLabel` — one cell derivation, both directions share it.
//
// Identity: everything keys by the row id — labels by `project_id`,
// cells by (instruction id, project id), variants by id. No mapper
// here ever matches by a display name.
//
// A mapper throw is a contract bug (a label naming a variant the
// served list does not hold, a mode disagreeing with its variant id,
// an unknown `state` literal): it propagates loudly, never disguised
// as data. These are unreachable through the command family —
// `variant_delete` moves the assignments of the deleted variant to the
// successor (LIB-023), and D-268's one-match rule keeps a label's
// `variant_id` and `mode` from disagreeing.

import type {
  AssignmentRecordWire,
  BulkAssignmentResultWire,
  LibraryTreeItemWire,
  LibraryVariantEntry,
  ProjectLabelEntry,
  RevisionRecordWire,
  RevisionSummaryRecordWire,
  VariantRecordWire,
} from '../../ipc/contract'
import type { ProjectColumn } from '../projects/types'
import type {
  AssignmentCell,
  BulkWriteResult,
  InstructionState,
  LibraryHeadingRow,
  LibraryInstructionRow,
  LibraryRevisionRow,
  LibraryTreeRow,
  LibraryVariantRow,
  ProjectLabel,
  RevisionOp,
  RevisionSnapshot,
} from './types'

/**
 * Narrows the wire's `state` string to the §6.4 vocabulary. The wire
 * types it `string` (the generated shape); the view-model is the
 * closed pair — an unexpected literal is a contract bug and throws,
 * class-only: the offending literal never interpolates (rule 8).
 */
export function toInstructionState(state: string): InstructionState {
  if (state !== 'active' && state !== 'hidden') {
    throw new Error('unknown library state literal (one of: active, hidden)')
  }
  return state
}

/** Maps one inline variant entry to the row's view-model. */
export function toVariantRow(entry: LibraryVariantEntry): LibraryVariantRow {
  return {
    id: entry.id,
    name: entry.name,
    isMain: entry.is_main,
    isEmpty: entry.is_empty,
  }
}

/**
 * Maps one variant command's record (the family answers its own
 * records, D-283's triage) into the tree's variant view-model. The
 * record serves no emptiness flag (only `variant_get` answers
 * `is_empty`), so the caller supplies it — a wire-served fact, never a
 * client-side derivation: the store's create fold passes the `empty`
 * arm's trivial truth or the copied main row's own flag (D-290
 * reading 7), the set-main fold maps its rows from the tree.
 */
export function variantRowFromRecord(
  record: VariantRecordWire,
  isEmpty: boolean,
): LibraryVariantRow {
  return {
    id: record.id,
    name: record.name,
    isMain: record.is_main,
    isEmpty,
  }
}

/** Maps one label entry to the instruction row's view-model. */
export function toProjectLabel(entry: ProjectLabelEntry): ProjectLabel {
  return {
    projectId: entry.project_id,
    name: entry.name,
    label: entry.label,
    color: entry.color,
    variantId: entry.variant_id ?? null,
    mode: entry.mode,
  }
}

/**
 * Maps one `library_get` tree item to its view-model. The wire order
 * IS the contract (§7.3: one flat position-ordered structure; OUT-001:
 * the file order equals the library order), so the mapping preserves
 * it and never re-sorts.
 */
export function toTreeRow(item: LibraryTreeItemWire): LibraryTreeRow {
  if (item.kind === 'heading') {
    const row: LibraryHeadingRow = {
      kind: 'heading',
      id: item.id,
      title: item.title,
      level: item.level,
      levelSkipped: item.level_skipped,
      fromLevel: item.from_level ?? null,
    }
    return row
  }
  const row: LibraryInstructionRow = {
    kind: 'instruction',
    id: item.id,
    title: item.title,
    state: toInstructionState(item.state),
    createdAt: item.created_at,
    updatedAt: item.updated_at,
    variantCount: item.variant_count,
    variants: item.variants.map(toVariantRow),
    labels: item.project_labels.map(toProjectLabel),
  }
  return row
}

/** Maps a `library_get` answer's tree, preserving the wire order. */
export function toTreeRows(items: readonly LibraryTreeItemWire[]): readonly LibraryTreeRow[] {
  return items.map(toTreeRow)
}

/**
 * The variant lookup the cell derivation reads — the named variant
 * MUST be in the served active list (the LIB-023 move keeps the
 * invariant true); a miss is a contract bug and throws.
 */
function variantOf(variants: readonly LibraryVariantRow[], variantId: string): LibraryVariantRow {
  const found = variants.find((variant) => variant.id === variantId)
  if (found === undefined) {
    throw new Error('a label names a variant the served active list does not hold')
  }
  return found
}

/**
 * The cell state of one assignment (R3's read mapping): the label's
 * mode names the shape; the named variant's flags finish it. A mode
 * that names no variant but is not `replace` (or names one while
 * `replace`) is the D-268 pair broken — a contract bug, thrown.
 */
export function cellFromLabel(
  label: ProjectLabel,
  variants: readonly LibraryVariantRow[],
): AssignmentCell {
  if (label.mode === 'replace') {
    if (label.variantId !== null) {
      throw new Error('a replace-mode label names a variant — the D-268 pair is broken')
    }
    return { state: 'custom', mode: 'replace' }
  }
  if (label.variantId === null) {
    // The class word, not the raw mode: `mode` crossed the wire as a
    // runtime-unvalidated union, so its text never interpolates
    // (rule 8's class-only diagnostics, D-452).
    throw new Error('a non-replace label names no variant — the D-268 pair is broken')
  }
  const variant = variantOf(variants, label.variantId)
  if (label.mode === 'extend') {
    return {
      state: 'custom',
      mode: 'extend',
      baseVariantId: variant.id,
      baseIsEmpty: variant.isEmpty,
    }
  }
  return variant.isMain
    ? { state: 'main', variantId: variant.id, isEmpty: variant.isEmpty }
    : { state: 'variant', variantId: variant.id, isEmpty: variant.isEmpty }
}

/**
 * The chip facts the write fold needs to rebuild a label — the
 * projects store's column carries exactly them (T-153's read), so the
 * fold passes the column structurally.
 */
export type ProjectChipFacts = Pick<ProjectColumn, 'id' | 'name' | 'label' | 'color'>

/**
 * R3's write mapping: the record a single-cell write command returned
 * (`assignment_set`/`assignment_set_custom` answer as it stands after
 * the command) mapped back into the label fact the tree row stores.
 * ONE target discrimination produces the variant/mode pair — the same
 * single match the read's label join makes, so the folded label is
 * indistinguishable from a freshly read one. `chip` supplies the
 * project's own facts (the record does not carry them); the fold gets
 * them from the projects store and reloads instead when it cannot.
 */
export function labelFromRecord(
  record: AssignmentRecordWire,
  chip: ProjectChipFacts,
): ProjectLabel {
  const target = record.target
  const { variantId, mode } =
    target.kind === 'variant'
      ? { variantId: target.value, mode: 'variant' as const }
      : target.kind === 'extend'
        ? { variantId: target.value.base, mode: 'extend' as const }
        : { variantId: null, mode: 'replace' as const }
  return {
    projectId: chip.id,
    name: chip.name,
    label: chip.label,
    color: chip.color,
    variantId,
    mode,
  }
}

/**
 * The insert index that keeps a fold-built label in the projects'
 * column order (LIB-001: labels render in the projects' own
 * `sort_order`). `columnIndexOf` maps a project id to its column
 * position — the store passes the projects store's order as a
 * `findIndex`-shaped lookup (-1 when the order does not hold the
 * project, e.g. archived since the read); such labels never advance
 * the insert index, and the next full read re-trues the list anyway
 * (the read is the truth).
 */
export function insertLabelIndex(
  labels: readonly ProjectLabel[],
  projectId: string,
  columnIndexOf: (projectId: string) => number,
): number {
  const own = columnIndexOf(projectId)
  let index = 0
  for (const label of labels) {
    const at = columnIndexOf(label.projectId)
    if (at >= 0 && at <= own) index++
  }
  return index
}

/**
 * Maps the bulk command's wire answer to the view-model the caller
 * consumes — the raw snake_case shape never crosses out of the store
 * (the boundary rule; the wire's `already_assigned` pair becomes the
 * id pair the matrix addresses).
 */
export function toBulkWriteResult(result: BulkAssignmentResultWire): BulkWriteResult {
  return {
    changed: result.changed,
    alreadyAssigned: result.already_assigned.map((pair) => ({
      projectId: pair.project_id,
      instructionId: pair.instruction_id,
    })),
  }
}

/**
 * Narrows the wire's `op` string to the §6.2 revision vocabulary (the
 * `toInstructionState` posture — the wire types it `string`; the
 * view-model is the closed set; an unexpected literal is a contract
 * bug and throws).
 */
export function toRevisionOp(op: string): RevisionOp {
  if (
    op !== 'create' &&
    op !== 'update' &&
    op !== 'hide' &&
    op !== 'restore' &&
    op !== 'delete' &&
    op !== 'revert'
  ) {
    throw new Error(
      'unknown revision op literal (one of: create, update, hide, restore, delete, revert)',
    )
  }
  return op
}

/** Narrows the summary's entity type (the same posture — class-only). */
function toRevisionEntityType(entityType: string): 'instruction' | 'variant' {
  if (entityType !== 'instruction' && entityType !== 'variant') {
    throw new Error('unknown revision entity type literal (one of: instruction, variant)')
  }
  return entityType
}

/**
 * The History list's mapping (T-195, D-303 reading 2): the summaries
 * map verbatim (id, entity type/id, the lossless `rev_no` string, the
 * narrowed op, the DB-002 stamp) and the wire order IS the display
 * order — the command answers newest first (D-192's ordering), the
 * mapping never re-sorts. `instruction` supplies the tree the entity
 * names resolve against: the instruction's own rows take the title,
 * an ACTIVE variant its name; a variant the tree does not hold (soft
 * deleted) maps with `entityName: null` and `entityDeleted: true` —
 * the panel fills the name from the snapshot and gates the Restore
 * button on the flag (D-303 readings 3 and 8).
 *
 * `restored` derives over the LIST itself (reading 7): a `delete` row
 * whose entity has a `restore` op row EARLIER in the served order (the
 * order is newest first, so "earlier" is "later in time" — no
 * timestamp fiddling, the sort the command already ran is the clock).
 */
export function toRevisionRows(
  summaries: readonly RevisionSummaryRecordWire[],
  instruction: LibraryInstructionRow | undefined,
): readonly LibraryRevisionRow[] {
  // The lookups build ONCE (rule 6's linear processing — the list is
  // DB-sourced and bounded only by the settings' per-entity limit
  // times the variant count): a variant-id → name map over the served
  // variants, and the NEWEST restore index per entity (the first in
  // the served newest-first order — "earlier in the list" is "later in
  // time").
  const variantNames = new Map<string, string>()
  for (const variant of instruction?.variants ?? []) {
    variantNames.set(variant.id, variant.name)
  }
  const newestRestoreIndexByEntity = new Map<string, number>()
  summaries.forEach((summary, index) => {
    if (summary.op === 'restore') {
      const entityId = summary.entity_id
      if (!newestRestoreIndexByEntity.has(entityId)) {
        newestRestoreIndexByEntity.set(entityId, index)
      }
    }
  })
  return summaries.map((summary, index) => {
    const entityType = toRevisionEntityType(summary.entity_type)
    const entityName =
      entityType === 'instruction'
        ? (instruction?.title ?? null)
        : (variantNames.get(summary.entity_id) ?? null)
    const restoredIndex = newestRestoreIndexByEntity.get(summary.entity_id)
    const restored = summary.op === 'delete' && restoredIndex !== undefined && restoredIndex < index
    return {
      id: summary.id,
      entityType,
      entityId: summary.entity_id,
      revNo: summary.rev_no,
      op: toRevisionOp(summary.op),
      createdAt: summary.created_at,
      entityName,
      entityDeleted: entityType === 'variant' && entityName === null,
      restored,
    }
  })
}

/**
 * The version view's mapping (T-195, D-303 reading 4): the wire's full
 * revision row carries the §9.8 canonical snapshot JSON verbatim; the
 * parse discriminates on the row's entity type — an instruction
 * version `{ name, state }`, a variant version `{ name, text }` (the
 * spec's own sentence). Every field must be a string and present: the
 * backend builds and validates the snapshot (ALG-070), so any shape
 * drift here is contract corruption and throws — never a laundered
 * fallback.
 */
export function toRevisionSnapshot(record: RevisionRecordWire): RevisionSnapshot {
  let parsed: unknown
  try {
    parsed = JSON.parse(record.snapshot)
  } catch {
    // The parse error's own text stays out of the message (rule 8's
    // posture for stored content); the revision id is the locator.
    throw new Error(`a revision snapshot is not valid JSON (revision ${record.id})`)
  }
  const asRecord = (value: unknown): Record<string, unknown> => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error(`a revision snapshot is not a JSON object (revision ${record.id})`)
    }
    return value as Record<string, unknown>
  }
  const asString = (value: unknown, field: string): string => {
    if (typeof value !== 'string') {
      throw new Error(`a revision snapshot's ${field} is not a string (revision ${record.id})`)
    }
    return value
  }
  const snapshot = asRecord(parsed)
  const entityType = toRevisionEntityType(record.entity_type)
  if (entityType === 'instruction') {
    return {
      kind: 'instruction',
      name: asString(snapshot['name'], 'name'),
      // §6.4's closed vocabulary — the same narrowing the live tree's
      // state goes through (an unknown literal is contract corruption,
      // the strict posture; the deleted seed type narrowed it too).
      state: toInstructionState(asString(snapshot['state'], 'state')),
    }
  }
  return {
    kind: 'variant',
    name: asString(snapshot['name'], 'name'),
    text: asString(snapshot['text'], 'text'),
  }
}
