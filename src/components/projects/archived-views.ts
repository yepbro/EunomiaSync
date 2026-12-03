// The archived-projects window's wire → facts mapper (T-481, D-446
// reading 1): one `project_get` answer — the per-entity read the
// window's fan-out already runs (D-396 reading 4) — to its display
// facts: the path and origin verbatim (the stored spellings; the
// wording maps at render), the archive stamp's date through
// `formatDate` — the settings-backups / excluded-views precedent
// (the D-308 pure mapper beside its window).
//
// The date form is the excluded twin's (D-446 reading 2): the
// calendar day only — no clock, no zone marker. UI-020's "time is
// always shown with the time zone" binds time renderings, and the
// neighboring stamps decide this one: the mock-up's row carries
// '3 Nov 2026' (app.js:4169) and the D-10 screens' "Added <date>"
// is the same date-only form (`formatDate`'s own contract — a date
// carries no wall time to qualify). The null arm (the wire served no
// stamp) maps to `null`, and a stored value `formatDate` cannot
// parse DEGRADES to the same null arm — the T-463 drifted-literal
// posture (D-408 reading 5: a wire lie must not render as the fact):
// the column is plain TEXT and the DB-014 verifier checks NULL/state
// coherence, not the format, so a malformed stamp reaches the mapper;
// rendering nothing beats rendering a fabricated day, and the row
// keeps its other facts. The window renders its date-less wording
// over the null arm either way — nothing fabricated, the D-396
// reading-4 posture.

import { DateFormatError, formatDate, type FormatDateOptions } from '../../date'
import type { ProjectGetResultWire } from '../../ipc/contract'

/** One archived row's display facts: the per-row `project_get`
 * answer in the window's render form. */
export type ArchivedRowFacts = {
  /** The canonical repository root, stored verbatim. */
  readonly path: string
  /** The origin (§6.2 closed vocabulary, the stored spelling — the
   * wording maps at render). */
  readonly origin: string
  /** The archive stamp's calendar day; `null` while the wire serves
   * no stamp or the stored value cannot parse — the date-less
   * wording renders over it. */
  readonly archivedAt: string | null
}

/**
 * Maps one `project_get` answer to the window's facts form.
 * `formatOptions` pins the stamp for tests exactly like the backups
 * and excluded mappers; production omits it (the system locale/zone).
 */
export function archivedRowFacts(
  answer: ProjectGetResultWire,
  formatOptions?: FormatDateOptions,
): ArchivedRowFacts {
  return {
    path: answer.path,
    origin: answer.added_via,
    archivedAt: answer.archived_at === null ? null : stampDay(answer.archived_at, formatOptions),
  }
}

/**
 * The stamp through `formatDate`, degraded to `null` when the stored
 * value cannot parse (the module notes' T-463 posture): only the
 * mapper's own typed error is swallowed — an unexpected throw rides
 * on to the caller (the component's per-row guard), never silenced
 * here.
 */
function stampDay(stamp: string, formatOptions: FormatDateOptions | undefined): string | null {
  try {
    return formatDate(stamp, formatOptions)
  } catch (caught: unknown) {
    if (caught instanceof DateFormatError) return null
    throw caught
  }
}
