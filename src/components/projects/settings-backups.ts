// The settings Backups tab's view-model (T-164, BKP-004, D-193/D-287):
// a pure module — no Vue imports — mapping the `backups_list` page's
// wire rows (BackupCopyRecord, D-193's row shape) onto the table's
// display rows, plus the bytes-to-display size formatter the house had
// none of (verified before this card; if a second consumer appears,
// its move to src/lib is that card's).
//
// Column facts (reading 3 of D-308): the date is `created_at` through
// src/date (UI-020's local time with the zone; the tooltip names the
// day part beside the file, BKP-012's fact); the file is `source_path`
// verbatim (D-193 ruling 4: the resolved §9.4 path IS the "file", one
// stable spelling per file); the run is `sync_run_id` verbatim (D-193
// ruling 1: the run's id IS the "sync run number" — no derived
// ordinal, §6.4's retention would renumber it), null for the
// swept-run honest cell. The wire's `status` is deliberately not
// mapped: BKP-004's column list and the frozen mock-up carry no status
// column — the view-model narrows to what renders (reading 5); the
// save action sends only the row's id and the status gate is the
// command's own refusal vocabulary (T-354/D-313 reading 5).
//
// The row order is the wire's own (newest first, D-122's sort key) and
// is never re-sorted here: a client re-sort would mask a wire lie.
// `formatOptions` pins the stamps' rendering for tests; production
// omits it (system locale/zone — the date module's documented
// defaults, the `toProjectColumn` mapper's exact shape).
import { formatDate, formatDateTime, type FormatDateOptions } from '../../date'
import type { BackupCopyRecord } from '../../bindings'

/** One table row: the four BKP-004 facts in display form plus the
 * row's id (the v-for key) and the tooltip's day part (BKP-012). */
export type BackupRowView = {
  /** The wire row's UUIDv7 id — the stable v-for key. */
  readonly id: string
  /** BKP-004's date: the copy's creation time, local wall time with
   * the zone (UI-020). */
  readonly when: string
  /** BKP-004's file: the copied file's resolved path, verbatim. */
  readonly file: string
  /** BKP-004's size: the checked byte size in display form. */
  readonly size: string
  /** BKP-004's sync run number: the creating run's id (D-193 ruling
   * 1); null when §6.4's cleanup swept the run — the honest cell. */
  readonly run: string | null
  /** The day part the BKP-012 save tooltip names beside the file. */
  readonly date: string
}

/**
 * Maps one page's wire rows onto the table's display rows, preserving
 * the served order. Pure: the same rows and options render the same
 * view every time.
 */
export function backupRowViews(
  rows: readonly BackupCopyRecord[],
  formatOptions?: FormatDateOptions,
): readonly BackupRowView[] {
  return rows.map((row) => ({
    id: row.id,
    when: formatDateTime(row.created_at, formatOptions),
    file: row.source_path,
    size: formatBackupSize(row.size_bytes, formatOptions?.locale),
    // The wire's two DTO forms spell the link differently (absent vs
    // null); both mean the same swept-run truth, one fold here.
    run: row.sync_run_id ?? null,
    date: formatDate(row.created_at, formatOptions),
  }))
}

/** The formatter's unit ladder. GB is the top deliberately: the wire
 * saturates `size_bytes` at `u32::MAX` (D-049), so no contract-served
 * value can reach TB — a TB branch would be dead code. */
const UNITS = ['B', 'KB', 'MB', 'GB'] as const
const UNIT_STEP = 1024

/**
 * Formats a byte count the mock-up's size column way ("8.4 KB"):
 * 1024-step units from the ladder above, the number through
 * `Intl.NumberFormat` with at most one fraction digit and the caller's
 * locale (undefined — the default — is the system locale, UI-020's
 * spirit; unit labels stay literal technical symbols). The unit is
 * picked BEFORE rounding, so a byte under the next unit still names
 * the smaller one — "1,024 KB" for `2 ** 20 − 1` is the pinned
 * characterization, not a bug. A negative or non-integer input is a
 * caller bug and throws (never silently rendered).
 */
export function formatBackupSize(bytes: number, locale?: Intl.LocalesArgument): string {
  if (!Number.isInteger(bytes) || bytes < 0) {
    throw new RangeError(`formatBackupSize expects a non-negative integer, got ${String(bytes)}`)
  }
  let unit = 0
  let value = bytes
  while (unit + 1 < UNITS.length && value >= UNIT_STEP) {
    value /= UNIT_STEP
    unit += 1
  }
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value)
  return `${number} ${UNITS[unit]}`
}
