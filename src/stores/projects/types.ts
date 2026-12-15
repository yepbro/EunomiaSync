// The projects domain's component-facing types (T-153, the wire →
// view-model boundary of the 2026-11-26 architecture review).
//
// The `Project` family below moved here VERBATIM from src/dev/seed/
// types.ts: these are the types the components read, and production
// code must not depend on the DEV seed for them — the seed now imports
// them FROM this module (the dependency is inverted: dev depends on
// production, never the reverse). The shapes are unchanged on purpose:
// the import flips are line-only, and every field the components read
// (SettingsGeneralTab's description/origin/syncedAt, SettingsSchemeTab's
// baseFile/extra flags, ProjectColumnHeader's baseFile) stays exactly
// as the seed carried it.
//
// `ProjectColumn` is the OTHER half of the boundary: the view-model the
// projects store serves (src/stores/projects/store.ts), mapped from the
// `projects_list` wire entry by src/stores/projects/mappers.ts. It
// carries exactly what the wire serves (MAIN-028's column facts) — the
// demo-only `Project` fields (description, path, origin, scheme,
// baseFile, the extra-file options, runs) are NOT fabricated here; the
// read for an ARBITRARY project's settings exists since T-382
// (`project_get`, D-293), and since T-511 its CALLER is live too: the
// column-header pencil reads the row through the actions layer's
// openSettings arm, whose payload builds through settingsFactsFromGet
// (D-304 reading 6's recorded follow-up, closed there). The matrix
// columns render `ProjectColumn`s from the store since T-511 (the
// components' prop is the `MatrixProject` union below — the seed demo
// stays assignable for the gallery and the specs, the T-170 direction);
// from T-169's family on, the matrix reads `ProjectColumn`s from the
// store.

/**
 * The matrix column's project, either serving world (T-511): the
 * projects store's served `ProjectColumn` in the live app, the seed
 * demo's `Project` in the gallery and the specs. Structurally a union —
 * the components read only the shared facts (name/label/color/status,
 * the header's seed-world stamp fallback). The COLUMN identity keys
 * (the filter set, the render keys) ride ui.ts's `projectToken` (the
 * id-first law: the id when carried, the name otherwise) — never a
 * bare display name; the cell assignment matrix rides the SAME tokens
 * since T-512/D-458 (the library store's id-keyed sparse matrix in the
 * live app, the seed demo's name-keyed one in its own), and only the
 * grid-local focus domain deliberately stays name-keyed (ui.ts's
 * identity note, the D-329/D-428 posture — D-458 reading 6's recorded
 * ruling).
 */
export type MatrixProject = Project | ProjectColumn

/** Where a project came from (the wire's `added_via` vocabulary). */
export type ProjectOrigin = 'manual' | 'scan'

/** The managed-block scheme (spec 5.x; derived from the core wire type). */
export type ProjectScheme = import('../../ipc/contract').Scheme

/**
 * Which position an extra file takes in the built document (the wire's
 * `extra_local_position`/`extra_project_position`; derived from the
 * core wire type).
 */
export type ExtraFilePosition = import('../../ipc/contract').ExtraFilePosition

/**
 * The per-project column state the matrix header shows as a sub-line:
 * ok (the short last-sync date), dirty (unsynced changes), external
 * (modified outside the app), unavailable (folder unreachable), deleted
 * (target file gone). The mapper derives it from the wire verdicts
 * (MAIN-028); cells of an unavailable project render disabled.
 */
export type ProjectStatus = 'ok' | 'dirty' | 'external' | 'unavailable' | 'deleted'

/** A tracked project — the UI's project model (the seed renders it in
 * the gallery and the specs; the pencil's served payload is
 * `settingsFactsFromGet` since T-511 — D-304 reading 6's caller). */
export type Project = {
  readonly name: string
  /** The short uppercase column label (demo `label`). */
  readonly label: string
  /** The column color chip, 6-digit hex (demo `color` / PS_PALETTE). */
  readonly color: string
  readonly description: string
  /** Absolute path of the target repository (demo data). */
  readonly path: string
  readonly origin: ProjectOrigin
  readonly scheme: ProjectScheme
  readonly baseFile: string
  readonly extraLocal: boolean
  readonly extraLocalPos: ExtraFilePosition
  readonly extraProject: boolean
  readonly extraProjectPos: ExtraFilePosition
  /** The long last-sync stamp the header tooltip shows (demo `syncedAt`). */
  readonly syncedAt: string
  readonly runs: number
  readonly status: ProjectStatus
}

/**
 * One matrix column's project, as the projects store serves it (T-153):
 * the `projects_list` facts (MAIN-028) plus the derived status — never
 * the raw wire entry. The identity is the row `id` (UUIDv7, DB-002):
 * every lookup, key and action address rides it, never the display name
 * (D-112: the availability event carries the id alone on purpose). The
 * order of the store's list is the wire order (`sort_order`, ALG-001).
 */
export type ProjectColumn = {
  /** The row id — the identity every project command addresses. */
  readonly id: string
  /** The display name (§6.9); travels beside the label for tooltips. */
  readonly name: string
  /** The color-badge label, 1–6 visible characters (DB-042). */
  readonly label: string
  /** The palette color (DB-040), the wire's stored member string. */
  readonly color: string
  /** The column state, derived by `toColumnStatus` (MAIN-028). */
  readonly status: ProjectStatus
  /**
   * Why the column is unavailable, in the D-084 verdict spellings
   * (`missing`, `not_a_directory`, `not_readable`, `no_git_entry`),
   * plus `probe_timed_out` — the per-project probe-budget expiry
   * (T-606 at the availability service, T-700 at the `projects_list`
   * read itself), a fact about the await, not the filesystem;
   * null while the folder is available (D-09's text half).
   */
  readonly unavailableReason: string | null
  /** DB-021's unsynced-changes flag (MAIN-028's dot icon). */
  readonly dirty: boolean
  /** SYS-008's external-change flag ("externally modified"). */
  readonly externalChanged: boolean
  /** SYS-009's target-deleted hint ("target deleted"). */
  readonly fileDeleted: boolean
  /**
   * SYS-010's lost-watch notice class (`gone` | `limit` | `other`),
   * null while the target file is watched — a polled fact (D-137's
   * P2-4), carried for the header's non-blocking notice.
   */
  readonly unwatchedReason: string | null
  /**
   * The last successful sync's instant, RAW — the wire's DB-002 UTC
   * ISO-8601 string, null until the first sync writes it (OUT-020).
   * Carried beside the display stamp so a consumer can render a
   * DIFFERENT form through src/date without re-parsing a rendered
   * string — MAIN-028's short sub-line ("19 Nov, 09:14") is exactly
   * that, the header's adopting card's rendering decision. Whatever
   * renders it, only src/date formats (the boundary rule).
   */
  readonly lastSyncedAt: string | null
  /**
   * The same stamp in DISPLAY form — `formatDateTime`'s rendering
   * (UI-020's local time with the zone; the date module's system
   * defaults in production), null before the first sync. The tooltip's
   * long form.
   */
  readonly syncedAt: string | null
}

/**
 * One archived row, as the projects store's include_archived read
 * serves it (T-439, D-396 reading 1 — D-10's assigned widening): the
 * identity facts the `projects_list` column entry carries for an
 * archived row (DB-014: an archived id is a first-class identity) —
 * id, name and the DB-040 color member the archived window's dot
 * renders. Nothing else is carried because the column form serves
 * nothing else: it has no path, no origin and no `archived_at` (the
 * display facts — the stamp's date among them, served by the
 * per-entity read since T-481/D-446 — ride the window's own per-row
 * `project_get` reads, D-396 reading 4).
 */
export type ArchivedRow = {
  /** The row id — the identity `project_restore` addresses (D-112). */
  readonly id: string
  /** The display name (§6.9). */
  readonly name: string
  /** The palette color (DB-040), the wire's stored member string. */
  readonly color: string
}

/*
 * Note on the wire's `state` field: the store's active read
 * (`projects_list(null)`) cannot model it — the wire itself documents
 * the field as always `"active"` there. The include_archived read
 * (D-396) models it as the filter it is: `toArchivedRows` keeps the
 * `state === 'archived'` rows only, so `ArchivedRow` carries no
 * state field of its own — every row it produces is archived by
 * construction.
 */
