/*
 * Seed types (T-363): the shape of the mock data the shell and the dev
 * gallery render. Ported from the frozen prototype's demo data — the
 * markup of docs/prototype/index.html (the matrix rows and assignment
 * cells) and the demo objects of docs/prototype/app.js (PROJECTS,
 * VARIANTS, SETTINGS). These are DATA shapes for the seed only; the
 * real wire types arrive through src/bindings.ts (tauri-specta) and
 * are never derived from this file.
 *
 * Family cards (T-364…T-367) extend this module with the shapes their
 * screens need (activity entries, help articles, scan results, sync
 * summary rows, archived projects, exclusions) — leave room, do not
 * reshape what is here without checking their cards.
 *
 * Production-owned shapes re-export (T-153, T-154, T-155, T-156): the
 * projects, library/assignments, sync and settings families' types live
 * in src/stores/{projects,library,sync,settings}/types.ts since the wire →
 * view-model boundary landed — components import them from there, and
 * THIS module re-exports so the seed's own data modules and demo
 * re-exports keep resolving. The dependency points one way: dev seed →
 * production types, never production → dev seed. The remaining domains
 * follow with their store cards (the same boundary rule).
 */

export type {
  ExtraFilePosition,
  Project,
  ProjectOrigin,
  ProjectScheme,
  ProjectStatus,
} from '../../stores/projects/types'

export type {
  Assignment,
  AssignmentMatrix,
  LibraryHeading,
  LibraryInstruction,
  LibraryRow,
  Variant,
} from '../../stores/library/types'

/* The sync family's re-export left with T-203: the seed's own demo
   rows died with them (the summary window is live over the sync
   store's `lastRun`, D-357 reading 1), and the components import the
   row shapes from stores/sync/types directly (the four-literal
   `SyncStatus` row enum died with the skeleton that read it — the
   production enum is `SyncProjectOutcome`). */

/* The settings family's addition (T-156): the §6.5 typed settings
   object, the Settings window's number-field identity and its §6.5
   ranges — moved to src/stores/settings/types.ts (the wire →
   view-model boundary). The `settingNumberRanges` const moved with
   them; the seed's demo settings module (the demo values and the
   demo range-error state) retired with T-206 — the live Settings
   window reads the store over the wire, and the range table is the
   store module's own (D-317). */
export type { SettingNumberField, SettingNumberRange, Settings } from '../../stores/settings/types'

/* The seed's own shapes below still build on the moved families'
   vocabularies (ArchivedProject's origin) — the names come from the
   store modules now. */
import type { ProjectOrigin } from '../../stores/projects/types'
/* ArchivedProject's `color` is the DB-040 member vocabulary (T-146). */
import type { ProjectColor } from '../../lib/project-colors'

/*
 * The history panel's demo shapes (HistoryOp/HistorySnapshot/
 * HistoryRevision, T-365) died with T-195: the panel is live over the
 * wire (LIB-026/027) and its view-models are the library store's own
 * (src/stores/library/types.ts — LibraryRevisionRow, RevisionSnapshot;
 * D-303 reading 1).
 */

/**
 * One typed block of the file-preview dialog's static sample
 * (T-366): the dialog renders template markup shaped like
 * markdown_preview's output (headings, paragraphs, lists, a code
 * block) without any renderer here — the real rendering is
 * markdown_preview's (7.10, SEC-005), T-359's behavior card. The
 * EDITOR's Preview tab no longer rides this type: it renders
 * markdown_preview's real output since T-190 (D-265), and the
 * editor's own sample (preview.ts) was removed with it; this type
 * dies together with the seed when the remaining skeleton surfaces
 * convert (HelpBlock/HelpArticle left with T-214 — the help
 * articles are app-resources Markdown now, D-306 reading 2). The
 * seed data rides the same DEV-only branch as the rest of the
 * bundle.
 */
export type PreviewBlock =
  | { readonly kind: 'heading'; readonly level: 2 | 3 | 4; readonly text: string }
  | { readonly kind: 'paragraph'; readonly text: string }
  | { readonly kind: 'code'; readonly text: string }
  | { readonly kind: 'list'; readonly items: readonly string[] }

/*
 * The projects family's shapes (T-366): the archived projects — all
 * DATA shapes for the seed only (the real wire types arrive through
 * src/bindings.ts). The scan walk's end-state stand-ins left with
 * T-158: the live window's rows are mapped from the wire
 * (./../../components/projects/scan-mappers), and the demo-walk data
 * has no consumer (D-295 reading 10). The Backups-tab row shape
 * (BackupRow, below) left its demo data with T-164: the tab reads its
 * own page through the paged `backups_list` (D-308); the type stays
 * only for the payload contract's legacy field. The exclusions shapes
 * (ExcludedPath/ExclusionReason) left with T-167: the window reads
 * its own `exclusions_list` (D-310 reading 1) and the wire's
 * `ExclusionEntry` is the row shape.
 */

/**
 * One archived-project row of the Archived-projects screen (demo
 * ARCHIVED, app.js ~4164). T-166 widened the stand-in onto the facts
 * the window's behavior consumes: `id` is the row identity
 * `project_restore` addresses (D-112 — every project command rides the
 * row id, DB-002 UUIDv7), and `color` is the DB-040 palette MEMBER the
 * wire serves (the demo's raw hex left with T-146's palette). `origin`
 * drives the same wording the settings modal's "Added" row uses;
 * `path`/`archivedAt` stay the owner's display facts — the widened
 * `projects_list` read serves neither yet (no `path`/`archived_at`/
 * `added_via` on the wire entry), so the owner supplies them until the
 * backend gap closes.
 */
export type ArchivedProject = {
  /** The row id — `project_restore`'s address (D-112). */
  readonly id: string
  readonly name: string
  readonly path: string
  /** The palette color (DB-040), the stored member string. */
  readonly color: ProjectColor
  /** The "Archived <date>" display stamp (the demo's rendered string). */
  readonly archivedAt: string
  readonly origin: ProjectOrigin
}

/**
 * The settings payload's legacy `backups` field shape (D-308 reading
 * 8): the settings Backups tab reads its own page through the paged
 * `backups_list` since T-164, so no renderer consumes these demo
 * display strings any more — the demo data module left with the tab's
 * card. The TYPE stays only because the payload contract still carries
 * the field (the frozen opener keeps passing it) until the App.vue
 * owner drops both.
 */
export type BackupRow = {
  readonly date: string
  readonly when: string
  readonly file: string
  readonly size: string
  /** The "#47" run label (display string). */
  readonly run: string
}

/*
 * The service screens' shapes (T-367): the activity entries and the
 * help articles — all DATA shapes for the seed only (the real wire
 * types arrive through src/bindings.ts; the About facts left with
 * T-212 — the window reads its own `app_info` (D-326 reading 1) and
 * the static pair lives in components/about/about-facts.ts, so no
 * About shape lives here). The sync summary and
 * pending ROW shapes left with T-155 (src/stores/sync/types.ts — the
 * wire → view-model boundary); the demo DATA stays in ./sync.ts. The
 * activity display types left with T-213: the live window serves the
 * wire rows (src/bindings.ts) and the component's own vocabulary
 * (src/components/activity/activity-catalog.ts). The help corpus's
 * typed blocks (HelpBlock/HelpArticle) left with T-214: the articles
 * are app-resources Markdown now (src/components/help/articles/,
 * D-306 reading 2).
 */
