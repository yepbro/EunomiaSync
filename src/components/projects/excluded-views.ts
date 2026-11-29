// The excluded-paths window's wire → view-model mapper (T-167, D-310
// reading 5): one `exclusions_list` row (the §6.2 `project_exclusions`
// wire primitive, src/ipc — never forked) to its display form — the
// fields verbatim and the "Added <date>" stamp — the settings-backups
// precedent (the D-308 pure mapper beside its tab).
//
// The wire's served order is kept as served (oldest first, DB-002's
// `created_at`/id order): a client re-sort would mask a wire lie, the
// backups mapper's own rule. The date is the calendar day through
// `formatDate` — date-only (the mock-up's stamp shows no time;
// UI-020's always-with-the-zone rule binds time renderings, and
// `formatDate`'s contract is that a date carries no wall time to
// qualify). Production omits the options (system locale/zone); tests
// pin both, reading exact literals under an explicit locale+zone.
//
// The badge's wording key is NOT mapped here: it is a rendering
// concern keyed by the §6.2 CHECK vocabulary, and the unknown-reason
// degrade (a foreign literal rendering verbatim) belongs to the
// component that owns the catalog — D-310 reading 4.

import { formatDate, type FormatDateOptions } from '../../date'
import type { ExclusionEntry } from '../../ipc/contract'

/** One excluded-path row in the window's display form. */
export type ExcludedRowView = {
  /** The row id (the wire's identity — `exclusion_remove`'s address
   * and the render list's key). */
  readonly id: string
  /** The canonical path, stored verbatim — the row's display text. */
  readonly path: string
  /** The stored reason literal (§6.2 CHECK vocabulary, the stored
   * spelling). The component keys the badge wording on it. */
  readonly reason: string
  /** The "Added <date>" stamp: `created_at` as the calendar day. */
  readonly date: string
}

/**
 * Maps the served exclusions to the display form, in the served order.
 * `formatOptions` pins the stamp for tests exactly like the backups
 * mapper's; production omits it (the system locale/zone).
 */
export function excludedRowViews(
  rows: readonly ExclusionEntry[],
  formatOptions?: FormatDateOptions,
): readonly ExcludedRowView[] {
  return rows.map((row) => ({
    id: row.id,
    path: row.path,
    reason: row.reason,
    date: formatDate(row.created_at, formatOptions),
  }))
}
