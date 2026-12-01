// The Activity window's typed vocabulary (T-213, D-302): the tables
// that turn a raw `activity_list` wire row into its display facts.
//
// The journal's action vocabulary is the backend's closed
// `Action::ALL` enum — 26 members in their stored `object.verb`
// spellings (`crates/eunomia-store/src/action_log.rs` `Action::as_str`,
// verified; the mock fixtures' `ACTION_MEMBERS` mirrors the same list).
// The spellings travel the wire as plain strings, so this module owns
// the frontend's closed twin: the `ACTIVITY_ACTIONS` tuple, the five
// type groups the §7.7 UI row names, and the per-action label keys —
// every table typed `satisfies` over the tuple. The two real drift
// gates (round-1 P2-4, stated precisely): a member added to
// `ACTIVITY_ACTIONS` fails `vue-tsc` here until it lands in each
// table (the L2 ruling: typed catalog tables); wire drift — a member
// the backend adds without this tuple knowing — is caught by the
// catalog spec's two-direction set equality against the fixtures'
// `ACTION_MEMBERS` mirror, which a Rust-side vocabulary change must
// update.
//
// The display label itself consumes the T-249 mapper
// (`entry-label.ts`): the mapper decides the exclusion-removed
// reading (legacy T-078 rows and native `exclusion.removed` rows, one
// label); every other row renders through this module's tables. Four
// actions carry a parametrized second form read from the row's
// `details` cell (LOG-001's bulk "one entry with the number of
// changes" — `Details::Bulk`, verified against the producers:
// `src-tauri/src/assignments.rs` writes Bulk for single sets too);
// `settings.changed` renders the entity's dotted key (D-051's
// designated carrier). T-428 (D-383 reading 3) adds the parametrized
// NAMED forms: a row whose entity resolves against the caller's
// name snapshot (entity-name.ts) renders "…: {name}", superseding
// the raw-action-only posture — the plain form survives as the
// degradation arm. A row whose action is somehow outside the
// vocabulary degrades to the raw string via the `unknown` message —
// the display never fabricates.
//
// The `details` parser is EXTRACTION, not discrimination: the mapper
// owns the exact one-key discrimination the D-119 literal needs;
// here each field is lifted from its canonical shape independently
// (`Details::Failure` legitimately carries three keys), and anything
// that does not parse yields null — the display degrades honestly.

import type { ActivityEntry } from '../../bindings'
import type { CatalogKey } from '../../i18n'
import { entityName, type EntityNames } from './entity-name'
import { activityEntryLabel } from './entry-label'

/** The closed action vocabulary, in `Action::ALL`'s order. */
export const ACTIVITY_ACTIONS = [
  'project.added',
  'project.changed',
  'project.archived',
  'project.restored',
  'settings.changed',
  'instruction.created',
  'instruction.changed',
  'instruction.hidden',
  'instruction.restored',
  'variant.created',
  'variant.changed',
  'variant.deleted',
  'variant.restored',
  'assignment.changed',
  'heading.created',
  'heading.changed',
  'heading.deleted',
  'sync.run_started',
  'sync.run_finished',
  'sync.run_aborted',
  'sync.run_cancelled',
  'sync.run_interrupted',
  'sync.project_result',
  'backup.created',
  'error.reported',
  'exclusion.removed',
] as const

/** One journal action, in its stored wire spelling. */
export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number]

/** The §7.7 UI row's five type groups (the type filter's options). */
export type ActivityGroup = 'projects' | 'library' | 'assignments' | 'sync' | 'backups'

/** The closed result vocabulary (the wire's outcome column). */
export type ActivityResult = 'ok' | 'skipped' | 'error'

/**
 * The action → type-group table. Every member maps (the satisfies
 * makes a new wire member a compile error here until it lands); the
 * two members no group names carry D-302 reading 3's recorded
 * placements (`settings.changed` → projects, `error.reported` →
 * sync — owner ruling D-389, 2026-11-30).
 */
export const ACTION_GROUPS = {
  'project.added': 'projects',
  'project.changed': 'projects',
  'project.archived': 'projects',
  'project.restored': 'projects',
  'settings.changed': 'projects',
  'instruction.created': 'library',
  'instruction.changed': 'library',
  'instruction.hidden': 'library',
  'instruction.restored': 'library',
  'variant.created': 'library',
  'variant.changed': 'library',
  'variant.deleted': 'library',
  'variant.restored': 'library',
  'assignment.changed': 'assignments',
  'heading.created': 'library',
  'heading.changed': 'library',
  'heading.deleted': 'library',
  'sync.run_started': 'sync',
  'sync.run_finished': 'sync',
  'sync.run_aborted': 'sync',
  'sync.run_cancelled': 'sync',
  'sync.run_interrupted': 'sync',
  'sync.project_result': 'sync',
  'backup.created': 'backups',
  'error.reported': 'sync',
  'exclusion.removed': 'projects',
} as const satisfies Record<ActivityAction, ActivityGroup>

/** The group's members, in `ACTIVITY_ACTIONS` order — the `actions`
 * filter value a type selection sends. */
export function actionsOfGroup(group: ActivityGroup): ActivityAction[] {
  return ACTIVITY_ACTIONS.filter((action) => ACTION_GROUPS[action] === group)
}

/**
 * The plain (parameterless) label key per action — the raw-action
 * variant's display. `exclusion.removed`'s entry serves only the
 * degraded no-path arm (a parseable path renders through the
 * mapper's parametrized label); the `unknown` message is the
 * out-of-vocabulary degradation.
 */
export const ACTION_LABELS = {
  'project.added': 'activity.action.projectAdded',
  'project.changed': 'activity.action.projectChanged',
  'project.archived': 'activity.action.projectArchived',
  'project.restored': 'activity.action.projectRestored',
  'settings.changed': 'activity.action.settingChanged',
  'instruction.created': 'activity.action.instructionCreated',
  'instruction.changed': 'activity.action.instructionChanged',
  'instruction.hidden': 'activity.action.instructionHidden',
  'instruction.restored': 'activity.action.instructionRestored',
  'variant.created': 'activity.action.variantCreated',
  'variant.changed': 'activity.action.variantChanged',
  'variant.deleted': 'activity.action.variantDeleted',
  'variant.restored': 'activity.action.variantRestored',
  'assignment.changed': 'activity.action.assignmentChanged',
  'heading.created': 'activity.action.headingCreated',
  'heading.changed': 'activity.action.headingChanged',
  'heading.deleted': 'activity.action.headingDeleted',
  'sync.run_started': 'activity.action.syncRunStarted',
  'sync.run_finished': 'activity.action.syncRunFinished',
  'sync.run_aborted': 'activity.action.syncRunAborted',
  'sync.run_cancelled': 'activity.action.syncRunCancelled',
  'sync.run_interrupted': 'activity.action.syncRunInterrupted',
  'sync.project_result': 'activity.action.syncProjectResult',
  'backup.created': 'activity.action.backupCreated',
  'error.reported': 'activity.action.errorReported',
  'exclusion.removed': 'activity.action.exclusionRemovedPlain',
} as const satisfies Record<ActivityAction, CatalogKey>

/**
 * The parametrized second form per bulk-capable action (LOG-001's
 * counted bulk entry; the details cell decides between this and the
 * plain label). Producers verified: `assignment.changed` ALWAYS
 * carries `Details::Bulk` (the single set writes `changed: 1` —
 * `src-tauri/src/assignments.rs:298-310`), so its plain form serves
 * the degraded no-details arm. For the other three actions NO
 * current producer reaches their plain forms directly: the rename
 * and re-level rows journal an entity (`instruction_update` →
 * `journal_instruction`, src-tauri/src/commands.rs:6639-6650;
 * `heading_update`, src-tauri/src/headings.rs:605-612 and 645-653)
 * and since T-428 (D-383 reading 3) render the NAMED form through
 * `ACTION_ENTITY_LABELS`, while the entity-less rows of these
 * actions are the counted bulk/move producers themselves
 * (`projects_reorder`'s `Details::Bulk`, `items_move`, heading
 * moves — the count forms below). The plain forms stay as the
 * degradation arm — an absent or unresolving entity beside no bulk
 * cell renders them (round-2 P2-2: the note states this plainly;
 * round-1 P2-3's producer split stands for the COUNT forms).
 */
export const ACTION_BULK_LABELS = {
  'project.changed': 'activity.action.projectsReordered',
  'instruction.changed': 'activity.action.instructionsMoved',
  'heading.changed': 'activity.action.headingMoved',
  'assignment.changed': 'activity.action.assignmentsChanged',
} as const satisfies Partial<Record<ActivityAction, CatalogKey>>

/**
 * The parametrized NAMED form per entity-carrying action (T-428,
 * D-383 reading 3's supersede): when the row's entity resolves
 * through the entity-name resolver, the label names the entity —
 * "Instruction changed: {name}" — and the plain form above survives
 * only as the degradation arm. The table lists exactly the actions
 * whose entity kind a store can name (D-383 reading 4): the
 * project/instruction/variant/heading families plus
 * `sync.project_result` (entity = project,
 * `src-tauri/src/sync_phase4.rs:436-445`);
 * `assignment.changed`'s kind is unresolvable, `backup.created`
 * names a backup no store carries, the sync-run rows name a run —
 * none is listed, all degrade to their plain forms.
 */
export const ACTION_ENTITY_LABELS = {
  'project.added': 'activity.action.projectAddedNamed',
  'project.changed': 'activity.action.projectChangedNamed',
  'project.archived': 'activity.action.projectArchivedNamed',
  'project.restored': 'activity.action.projectRestoredNamed',
  'instruction.created': 'activity.action.instructionCreatedNamed',
  'instruction.changed': 'activity.action.instructionChangedNamed',
  'instruction.hidden': 'activity.action.instructionHiddenNamed',
  'instruction.restored': 'activity.action.instructionRestoredNamed',
  'variant.created': 'activity.action.variantCreatedNamed',
  'variant.changed': 'activity.action.variantChangedNamed',
  'variant.deleted': 'activity.action.variantDeletedNamed',
  'variant.restored': 'activity.action.variantRestoredNamed',
  'heading.created': 'activity.action.headingCreatedNamed',
  'heading.changed': 'activity.action.headingChangedNamed',
  'heading.deleted': 'activity.action.headingDeletedNamed',
  'sync.project_result': 'activity.action.syncProjectResultNamed',
} as const satisfies Partial<Record<ActivityAction, CatalogKey>>

/** The `unknown` message key (the out-of-vocabulary degradation). */
export const UNKNOWN_ACTION_KEY = 'activity.action.unknown' satisfies CatalogKey

/** The details facts a row's `details` cell carries for display. */
export type ParsedDetails = {
  /** `Details::Bulk`'s changed count (LOG-001's bulk entry). */
  readonly changed: number | null
  /** `Details::File`'s path, or `Details::Failure`'s optional one. */
  readonly path: string | null
  /** `Details::Failure`'s §10 registry code. */
  readonly code: string | null
}

const NO_DETAILS: ParsedDetails = { changed: null, path: null, code: null }

/** The `FailureCode` newtype's registry shape (verified:
 * `crates/eunomia-store/src/action_log.rs` — `E_` plus uppercase
 * alphanumeric groups joined by single underscores). */
const FAILURE_CODE_SHAPE = /^E_[A-Z0-9]+(_[A-Z0-9]+)*$/

/**
 * Lifts the display facts from one row's `details` JSON text.
 * Per-field extraction over the three canonical `Details` shapes
 * (`{"changed":N}`, `{"path":"…"}`, `{"code":"E_…","path":…?,
 * "os_code":…?}` — see the module notes for the extraction-vs-
 * discrimination split); any unusable cell yields the all-null
 * answer, and the `os_code` is deliberately not lifted (a
 * diagnostic fact, LOG-005's file-log half).
 */
export function parseDetails(details: string | null | undefined): ParsedDetails {
  if (details === null || details === undefined) return NO_DETAILS
  let parsed: unknown
  try {
    parsed = JSON.parse(details) as unknown
  } catch {
    return NO_DETAILS
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return NO_DETAILS
  const record = parsed as Record<string, unknown>
  return {
    changed:
      typeof record.changed === 'number' && Number.isInteger(record.changed) && record.changed >= 0
        ? record.changed
        : null,
    path: typeof record.path === 'string' && record.path.length > 0 ? record.path : null,
    code:
      typeof record.code === 'string' && FAILURE_CODE_SHAPE.test(record.code) ? record.code : null,
  }
}

/** The display label of one journal row: the mapper's descriptor
 * with the interpolation params attached. */
export type ActivityRowLabel = {
  readonly key: CatalogKey
  readonly params: Readonly<Record<string, string | number>>
}

/**
 * The row's display label (D-302 reading 4, extended by T-428):
 * the T-249 mapper's exclusion-removed descriptor passes through with
 * its path; the raw-action variant resolves through the label tables —
 * the parametrized bulk form when the row carries a `Details::Bulk`
 * count (the row's own fact, D-383 reading 4 — it outranks the name:
 * an `items_move` row counts its moved range even though it carries
 * an entity), the NAMED form when the row's entity resolves through
 * the `names` snapshot (D-383 readings 2–3 — a null or empty
 * snapshot, an absent entity, an unresolvable kind or a missing id
 * all degrade to the plain form; nothing is fabricated), the dotted
 * key for `settings.changed`, the plain form otherwise, and the raw
 * string itself for an action outside the vocabulary. `names` is
 * optional so the existing callers and tests stay honest without a
 * snapshot: omitting it is the degraded world.
 */
export function activityRowLabel(entry: ActivityEntry, names?: EntityNames): ActivityRowLabel {
  const mapped = activityEntryLabel(entry)
  if (mapped.kind === 'exclusionRemoved') {
    return { key: mapped.key, params: { path: mapped.params.path } }
  }
  const raw = mapped.action
  if (!Object.prototype.hasOwnProperty.call(ACTION_LABELS, raw)) {
    // An action outside the closed vocabulary (no current producer):
    // the display degrades to the raw string, never fabricates.
    return { key: UNKNOWN_ACTION_KEY, params: { action: raw } }
  }
  // Verified a member by the hasOwnProperty guard above.
  const action = raw as ActivityAction
  if (action === 'settings.changed') {
    // D-051's designated carrier: the entity names the §6.5 dotted
    // key; a degraded entity-less row renders the empty key.
    const key = entry.entity_type === 'setting' && entry.entity_id != null ? entry.entity_id : ''
    return { key: ACTION_LABELS[action], params: { key } }
  }
  const changed = parseDetails(entry.details).changed
  const bulkKey = (ACTION_BULK_LABELS as Record<ActivityAction, CatalogKey | undefined>)[action]
  if (bulkKey !== undefined && changed !== null) {
    return { key: bulkKey, params: { count: changed } }
  }
  if (names !== undefined && mapped.entityType !== null && mapped.entityId !== null) {
    const entityKey = (ACTION_ENTITY_LABELS as Record<ActivityAction, CatalogKey | undefined>)[
      action
    ]
    if (entityKey !== undefined) {
      const name = entityName(names, mapped.entityType, mapped.entityId)
      if (name !== null) return { key: entityKey, params: { name } }
    }
  }
  return { key: ACTION_LABELS[action], params: {} }
}
