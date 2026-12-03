// The wire → view-model mappers of the projects domain (T-153, the
// boundary rule of the 2026-11-26 architecture review).
//
// PURE functions, one direction: a `projects_list` wire entry (or one
// change of the `state://project-availability` / `state://file-changed`
// diff) in, a view-model out. The store serves
// ONLY these view-models — raw wire shapes never leak past this module,
// and no field the wire does not serve is fabricated here (the demo
// fields of the UI's full `Project` model — description, path, scheme,
// baseFile, runs — never appear in a column). The read for an
// ARBITRARY project's settings EXISTS on the wire since T-382
// (`project_get`, D-293 — the prefill field set), and its CALLER is
// live since T-511: the column-header pencil reads the row through
// the shell's settings opener, whose payload builds through
// settingsFactsFromGet (settings-facts.ts — D-304 reading 6's recorded
// follow-up, closed with its caller).
//
// Timestamps: the display stamp is formatted HERE and only through
// src/date (`formatDateTime`, UI-020's local time with the zone) — no
// hand-rolled formatting anywhere in the domain. The options parameter
// exists so tests can pin a locale/zone deterministically; production
// (the store) calls with the defaults (the system's own locale/zone).
//
// Identity: everything is keyed by the wire row's `id` — the event
// diff's shape (D-112) is built around it (the payload deliberately
// carries no name), and no mapper here ever matches by a display name.

import { formatDateTime, type FormatDateOptions } from '../../date'
import type {
  ProjectAvailabilityEventWire,
  ProjectColumnEntryWire,
  ProjectFileChangeWire,
} from '../../ipc/contract'
import type { ArchivedRow, ProjectColumn, ProjectStatus } from './types'

/** One change entry of the `state://project-availability` diff. */
export type AvailabilityChangeWire = ProjectAvailabilityEventWire['changes'][number]

/**
 * The wire verdict half `toColumnStatus` reads — the availability
 * flags, the watch pair and the dirty flag, exactly as `projects_list`
 * serves them per row.
 */
export type ColumnVerdicts = Pick<
  ProjectColumnEntryWire,
  'available' | 'unavailable_reason' | 'dirty' | 'external_changed' | 'file_deleted'
>

/**
 * Derives the column status from the wire verdicts (MAIN-028: the
 * header shows ONE state). A column can hold several verdicts at once
 * (SYS-008: dirty and external are independent, and an unavailable
 * folder says nothing about the rest), so the mapping is a precedence,
 * not a case split — most blocking for the NEXT sync first:
 *
 * 1. `unavailable` — the folder is gone/unreadable (D-084): the sync
 *    skips the project entirely (D-09), so no other verdict matters;
 * 2. `deleted` — the target file is gone (SYS-009): there is nothing
 *    to sync into;
 * 3. `external` — the file differs from the build (SYS-008): the next
 *    sync would overwrite outside changes;
 * 4. `dirty` — the app holds unsynced changes (DB-021);
 * 5. `ok` — none of the above: the clean column shows its last sync.
 */
export function toColumnStatus(verdicts: ColumnVerdicts): ProjectStatus {
  if (!verdicts.available) return 'unavailable'
  if (verdicts.file_deleted) return 'deleted'
  if (verdicts.external_changed) return 'external'
  if (verdicts.dirty) return 'dirty'
  return 'ok'
}

/**
 * Maps one `projects_list` wire entry to the column view-model — the
 * only shape the store serves. `formatOptions` pin the stamp's
 * rendering for tests; production omits it (system locale/zone, the
 * date module's documented defaults). A row before its first sync
 * carries `last_synced_at: null` on the wire and `syncedAt: null` in
 * the view-model — no fabricated date (OUT-020).
 */
export function toProjectColumn(
  entry: ProjectColumnEntryWire,
  formatOptions?: FormatDateOptions,
): ProjectColumn {
  return {
    id: entry.id,
    name: entry.name,
    label: entry.label,
    color: entry.color,
    status: toColumnStatus(entry),
    unavailableReason: entry.unavailable_reason ?? null,
    dirty: entry.dirty,
    externalChanged: entry.external_changed,
    fileDeleted: entry.file_deleted,
    unwatchedReason: entry.unwatched_reason ?? null,
    // The raw DB-002 instant rides beside the display stamp: a
    // consumer renders OTHER forms (MAIN-028's short sub-line) through
    // src/date without re-parsing a rendered string.
    lastSyncedAt: entry.last_synced_at ?? null,
    syncedAt:
      entry.last_synced_at === null || entry.last_synced_at === undefined
        ? null
        : formatDateTime(entry.last_synced_at, formatOptions),
  }
}

/**
 * Maps a `projects_list` answer to the ordered column list. The wire
 * order IS the contract (ALG-001's `sort_order` read order — the
 * column order PRJ-019/020 persists), so the mapper preserves it and
 * never re-sorts.
 */
export function toProjectList(
  entries: readonly ProjectColumnEntryWire[],
  formatOptions?: FormatDateOptions,
): readonly ProjectColumn[] {
  return entries.map((entry) => toProjectColumn(entry, formatOptions))
}

/**
 * Applies one availability change to a column view-model, returning the
 * updated row (pure — the store folds the event's changes over its
 * list with this). Only the availability half moves: the event's
 * payload is the verdict pair alone (D-112), and the status is
 * recomputed from the row's other flags plus the new verdict — a
 * folder that went missing over a dirty project still reads
 * `unavailable` afterwards. A change for an id the store does not hold
 * is the caller's concern (the store drops it: a benign race under the
 * event's at-least-once delivery, reconciled by the next read).
 */
export function applyAvailabilityChange(
  column: ProjectColumn,
  change: AvailabilityChangeWire,
): ProjectColumn {
  const unavailableReason = change.available ? null : (change.unavailable_reason ?? null)
  return {
    ...column,
    unavailableReason,
    status: toColumnStatus({
      available: change.available,
      unavailable_reason: unavailableReason,
      dirty: column.dirty,
      external_changed: column.externalChanged,
      file_deleted: column.fileDeleted,
    }),
  }
}

/**
 * Applies one `state://file-changed` change to a column view-model,
 * returning the updated row (pure — the store folds the event's changes
 * over its list with this). Only the §5.7 watch pair moves: the event's
 * payload is the flag pair alone (the wire carries no name, no dirty
 * half), and the status is recomputed from the row's OTHER verdicts
 * plus the new pair. The dirty flag is DB-021's, a different service's
 * truth — the fold never writes it, so a file that turns up modified
 * over a dirty project reads `external` while the flag stays, and a
 * cleared external verdict falls back to `dirty`, never to `ok` blindly
 * (SYS-008's independence, MAIN-028's one-visible-state precedence).
 * Availability is likewise not the event's to move: the column's own
 * `unavailableReason` is the recorded verdict, and the fold reads
 * `available` as `unavailableReason === null` — the wire's stated
 * pairing invariant (D-084: an unavailable verdict always carries one
 * of the recorded reason spellings; `projects_list` serves the pair,
 * and `watch_verdict` serves clean flags for an unavailable row), so
 * the derivation cannot flip an unavailable column on a served shape.
 * An unavailable folder also outranks every §5.7 flag in the
 * precedence.
 * A change for an id the store does not hold is the caller's concern
 * (the store drops it: a benign race under the event's at-least-once
 * delivery, reconciled by the next read).
 */
export function applyProjectFileChange(
  column: ProjectColumn,
  change: ProjectFileChangeWire,
): ProjectColumn {
  return {
    ...column,
    externalChanged: change.external_changed,
    fileDeleted: change.file_deleted,
    status: toColumnStatus({
      available: column.unavailableReason === null,
      unavailable_reason: column.unavailableReason,
      dirty: column.dirty,
      external_changed: change.external_changed,
      file_deleted: change.file_deleted,
    }),
  }
}

/**
 * Folds an include_archived `projects_list` answer into the archived
 * view-models (T-439, D-396 reading 1 — DB-014: an archived id is a
 * first-class identity, so the widened read serves both states and
 * the filter is the mapper's): the `state === 'archived'` rows keep
 * their served order (ALG-001's `sort_order`, §6.4 "archiving keeps
 * their place") and map the three served identity facts — nothing
 * else is carried because the column form serves nothing else (the
 * display facts are the archived window's own per-row `project_get`
 * reads, D-396 reading 4). The active rows of the same answer are the
 * caller's concern (the store's ACTIVE columns never re-read here).
 */
export function toArchivedRows(entries: readonly ProjectColumnEntryWire[]): ArchivedRow[] {
  return entries
    .filter((entry) => entry.state === 'archived')
    .map((entry) => ({ id: entry.id, name: entry.name, color: entry.color }))
}
