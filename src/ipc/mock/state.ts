// The mock backend's in-memory state (T-141): everything the mock commands
// read and mutate. Initialized lazily from the fixture generator, reset by
// tests through `resetMockState`.
//
// One row type (`MockProjectRow`) is the single source of truth; the one
// row DTO the wire serves (`ProjectDto`, T-632) is mapped from it once
// (`toProjectDto`), and the per-command shapes (`ProjectColumnEntry`'s
// verdicts, `AddedProject`'s warning) compose over it — exactly like the
// Rust side maps one `projects` row onto the DTO.

import type {
  ActivityEntryWire,
  AddedProjectWire,
  AssignmentRecordWire,
  AssignmentTargetWire,
  BackupCopyRecordWire,
  BaseName,
  Color,
  ExtraFilePosition,
  Scheme,
  DbBackupInfo,
  DbVerifyViolationWire,
  DirtyEventWire,
  ExclusionEntry,
  FileChangedEventWire,
  ProjectAvailabilityEventWire,
  ProjectColumnEntryWire,
  ProjectDtoWire,
  RevisionRecordWire,
  SettingItem,
  UpdateCheckResultWire,
  UpdateStartupStatusWire,
  VariantRecordWire,
} from '../contract'
import type { SyncRunSummary_Serialize } from '../../bindings'
import type { ExclusionFixture, ProjectFixture } from '../fixtures/domain'
import {
  BASE_TS_MS,
  DAY_MS,
  generateActivityEntries,
  generateDbBackups,
  generateFixtures,
  parseFixtureProfile,
  type FixtureProfile,
} from '../fixtures/generator'
import { isoUtc } from '../fixtures/rng'
import { DEFAULT_SETTINGS } from '../fixtures/settings'
import { mockEventBus } from './events'
import { version as appVersion } from '../../../package.json'

/** The §6.2 CHECK vocabularies for the mock rows. */
export type MockProjectState = 'active' | 'archived'
export type MockProjectScheme = Scheme
export type MockProjectBaseName = BaseName
export type MockHintPosition = ExtraFilePosition

/** One `projects` row in the mock store (§6.2 columns the UI can reach). */
export type MockProjectRow = {
  id: string
  path: string
  name: string
  label: string
  color: Color
  /**
   * §6.2's `description` column (PRJ-008's editable field, T-106):
   * fixture rows seed the column default `''`; `projectUpdate` writes
   * it and every project read serves it (T-382's per-entity prefill
   * read; since T-632 the one DTO rides `projectsList` too).
   */
  description: string
  state: MockProjectState
  /**
   * When the row was archived (§6.4, the `archived_at` column): the
   * mock twin of the store's invariant `archived_at IS NOT NULL ⟺
   * state = 'archived'` — `null` while active, stamped by
   * `projectArchive`, cleared by `projectRestore`. The fixture
   * generator seeds deterministic stamps (the BASE_TS era); UI tests
   * stage their own worlds by editing the row directly (the
   * §5.7-marking posture). `projectGet` serves it (T-481/D-446 — the
   * archive window's stamp fact rides the per-entity read).
   */
  archivedAt: string | null
  addedVia: 'manual' | 'scan'
  sortOrder: number
  scheme: MockProjectScheme
  baseName: MockProjectBaseName
  extraLocalEnabled: boolean
  extraLocalPosition: MockHintPosition
  extraProjectEnabled: boolean
  extraProjectPosition: MockHintPosition
  available: boolean
  unavailableReason: string | null
  dirty: boolean
  /** §5.7 SYS-008: the target file differs from the build (D-137). */
  externalChanged: boolean
  /** §5.7 SYS-009: the target file is gone after a recorded sync. */
  fileDeleted: boolean
  /**
   * §5.7 SYS-010: why the target file is NOT being watched — the
   * closed vocabulary `'gone' | 'limit' | 'other'` (the refusal
   * class, D-155); `null` when nothing was lost. Row state exactly
   * like the §5.7 flags: a UI test edits the row, the carrier maps
   * it onto the wire.
   */
  unwatchedReason: string | null
  lastSyncedAt: string | null
  /**
   * The sync-run stand-in's D-25 trigger (§9.4 phase 1 step 6, T-394):
   * the preflight finds this row's build EMPTY over a NON-EMPTY target
   * file — the situation a run stops to confirm. A UI test flags the
   * row; `syncRun` consumes it as the confirmation list whenever
   * `confirm_empty` is not `true`.
   */
  emptyBuildOverNonEmptyFile: boolean
  /**
   * The sync-run stand-in's phase-1 fact for the row (T-394): the
   * target file already matches the build, so the write step answers
   * `unchanged` — nothing is written, and phase 4's unchanged stamp
   * still moves the row's sync time. The verdict needs the §6.5
   * `sync.skip_identical` setting too (phase 1 step 5's own
   * conjunction: with the setting off, the run rewrites the matching
   * file like any other and the row is `written`). Precedence over
   * `writeFails`: a file that is not written cannot fail the write.
   */
  targetMatchesBuild: boolean
  /**
   * The sync-run stand-in's phase-3 fact for the row (T-394): the
   * write step refuses, the row answers `failed` with its typed code,
   * and its §5.7 state and sync stamp keep their previous values
   * (OUT-020) — the file was not written. The RUN continues (§9.4
   * phase 3 step 3: a failed write stops one project, never the run).
   */
  writeFails: boolean
}

/** The whole mutable store the mock commands serve from. */
export type MockState = {
  projects: MockProjectRow[]
  settings: SettingItem[]
  activity: ActivityEntryWire[]
  /**
   * The `db-backups/` copies (§7.10 `db_backups_list`, the §10
   * recovery screen's list). Seeded per profile by the fixture
   * generator (newest first); tests stage their own worlds — the
   * empty folder, a copy that later vanishes — through
   * `setMockDbBackups`. The real folder's contents change outside the
   * app (ERR-001's daily copies, D-049's pre-recovery preserves), so
   * a list that drifts between render and send is a REAL state the
   * screen must survive, not a mock-only fiction.
   */
  backups: DbBackupInfo[]
  /**
   * The `db_verify` answer's source (§7.10/§6.3, the diagnostics
   * section's sweep, T-210). The mock's in-memory store is the healthy
   * world the fixtures build — the seeded default is the honest empty
   * list; tests stage a violated world through `setMockDbViolations`
   * (the `setMockDbBackups` posture), because no second database
   * exists for the mock to corrupt.
   */
  dbViolations: DbVerifyViolationWire[]
  /** The D-10 screen's rows (§6.2 `project_exclusions`), in wire shape. */
  exclusions: ExclusionEntry[]
  /**
   * The library tree rows (§6.2 `library_items` + the active variants
   * of `instruction_variants`), in `position` order — `libraryGet`
   * (T-083) maps them onto the wire the way `toColumnEntry` maps a
   * project row, and the instruction lifecycle commands (T-328)
   * write them. Dates are derived deterministically from the fixture
   * era's base instant (one second per position).
   */
  library: MockLibraryRow[]
  /**
   * The assignment rows (§6.2 `project_instructions`), the fixture
   * generator's referentially-honest set — `libraryGet`'s label join,
   * the variant commands' delete-flow moves (T-329) and the future
   * assignment commands read and write them. The mutable twin of the
   * readonly fixture shape: the seeding spreads the fixtures in.
   */
  assignments: MockAssignmentRow[]
  /** LIB-026/027 history rows written by the mock library commands. */
  revisions: MockRevisionRow[]
  /**
   * The §6.2 `backup_records` rows (T-125, BKP-004): the project
   * Backups tab's listing. Seeded deterministically per project (the
   * fixture era's stamps, mixed statuses, one run-orphaned `None`
   * link — §6.4's run cleanup leaves those honestly); no mock command
   * writes them yet (the `syncRun` stand-in does not model phase 2),
   * so tests edit the rows directly, exactly like the §5.7 markings.
   */
  backupRecords: MockBackupRecordRow[]
  /** The journal's next autoincrement id (§6.2 `action_log.id`). */
  nextActivityId: number
  /**
   * Whether a mock scan is live (§7.10 `scan_start`/`scan_cancel`): the
   * second-start `E_SYNC_RUNNING` arm's flag, cleared on every exit of
   * the mock walk.
   */
  scanning: boolean
  /** The live mock scan's cancel latch (`scan_cancel` flips it). */
  scanCancelled: boolean
  /**
   * The last COMPLETED scan's reported repository keys (§7.10
   * `scan_commit`'s SEC-003 rule, T-077/D-179): the only paths
   * `scanCommit` admits. Replaced by every completed mock walk; a
   * cancelled walk leaves it untouched (ERR-002).
   */
  scanFindings: string[]
  /**
   * The `syncRun` stand-in's memory of its last completed run (T-121):
   * the answer's summary payload remembered verbatim plus the
   * run-level §10 code. The verdicts include the two user-shaped
   * stops' `aborted` (T-394); the code stays `null` because those
   * stops carry the empty §10 literal the D-138 first-reader seam
   * collapses to "no code" — the error abort's coded entry
   * (`sync.run_aborted`) is the stand-in's documented unmodelled
   * path, and the per-project rows carry their own codes either way.
   * A one-run memory, not a history: a later run replaces it, a reset
   * clears it, and the seeded fixture carries none (the mock writes
   * no run rows — `syncRun`'s own documented limit, so the two sync
   * reads serve from this memory instead of mirroring the store).
   */
  lastSyncRun: { summary: SyncRunSummary_Serialize; errorCode: string | null } | null
  /**
   * The `finished_at` of the last mock run with the `success` verdict
   * (MAIN-027's rule mirrored): moved only by a success, never by a
   * `partial`/`failed` run — the stand-in's own approximation of the
   * derived "newest success run" read (no run history exists to
   * derive from).
   */
  lastSyncSuccessAt: string | null
  /**
   * The live mock sync run's three facts (T-394, §9.4's own state):
   * `syncing` is the flag guard phase 0 holds (the second start's
   * `E_SYNC_RUNNING` arm — the scanStart twin), `syncCancelled` is
   * the cancel latch `syncCancel` flips (the run's one consultation
   * reads it), and `syncPastNoReturn` is the point-of-no-return mark
   * (a cancel latched after it answers `tooLate` and the run
   * finishes). All three clear on every exit of the mock run, the
   * flag-guard's RAII posture.
   */
  syncing: boolean
  syncCancelled: boolean
  syncPastNoReturn: boolean
  /**
   * The live mock update check's cancel window (T-394, the
   * `scanCancelled` twin): `updateChecking` is held while the
   * one-yield check promise is in flight, `updateCheckCancelled` is
   * the latch `updateCancel` flips inside that window — the check
   * observes it and answers the payload-less `cancelled` outcome.
   * Both clear on every exit of the check.
   */
  updateChecking: boolean
  updateCheckCancelled: boolean
  /**
   * The startup-check sim's settled state (T-394, §7.10
   * `update_startup_status`): one of the six wire literals, driven by
   * tests through `setMockStartupUpdateStatus` the way
   * `applyMockAvailability` drives the probe verdicts. The default is
   * the deterministic settled verdict (the completed up-to-date arm
   * — the mock has no startup task, no network and no feed, so the
   * honest settled answer is what `updateCheck` answers); production's
   * `notStarted`/`checking`/`disabled`/`cancelled`/`failed` lifecycle
   * has no mock driver of its own — the status command READS this
   * state, it never advances it.
   */
  startupUpdateStatus: UpdateStartupStatusWire
  /**
   * The confirmed-install sim's feed fact (T-394): whether the
   * post-confirmation re-check finds a newer release. The default
   * `false` is the deterministic up-to-date feed every mock check
   * answers — so the honest confirmed answer is `upToDate`; a UI test
   * flips the flag to drive the `installed` arm (an update the feed
   * announced and the platform installer accepted).
   */
  installFindsUpdate: boolean
  /**
   * The update card's staged check verdict (T-211): the answer
   * `updateCheck` serves when set — the About card's available arm needs
   * a release the feed announced (UPD-002/REL-002), which the settled
   * default below cannot describe. `null` is the settled verdict
   * (`settledUpToDateUpdate`), so an undriven world keeps every
   * pre-existing pin's answer byte-for-byte.
   */
  updateCheckVerdict: UpdateCheckResultWire | null
  /**
   * The update card's staged §10 arms (T-211): the mock has no network
   * to fail against, so the transport failure is a driven world fact —
   * `updateCheckFails` makes `updateCheck` reject with the exact
   * `E_UPDATE_FAILED` envelope, `updateInstallFails` makes the
   * CONFIRMED `updateInstall` call reject the same way (the download /
   * install half's failure arm; "update not installed; work
   * continues"). The unconfirmed call's `needsConfirmation` protocol
   * arm is NOT gated by the latches: the protocol answers before any
   * wire work, exactly the real command's order (D-245's
   * confirmation-before-plugin-construction arm).
   */
  updateCheckFails: boolean
  updateInstallFails: boolean
  /**
   * The §10 Backups export's dialog stand-in (T-394, BKP-012): the
   * OS save dialog is not model-able in a browser mock, so the cancel
   * arm (`null` — "the user cancelled the dialog") is drivable through
   * this one-shot latch. `backupSave` CONSUMES it (clears the flag)
   * when it answers the cancel — the next export opens a fresh
   * dialog, the way the real per-call dialog does.
   */
  backupExportCancelled: boolean
  /**
   * The close-confirmation flow's one-way latch (T-123/D-219): `true`
   * once a mock `syncConfirmExit` call was accepted. The stand-in's
   * own memory of the confirm — nothing drives it from the mock side
   * (the mock has no window machinery to intercept a close), and the
   * EXIT itself is not model-able in a browser mock (no process to
   * end — the documented limit `syncConfirmExit` carries); what the
   * bit gives the dialog's future tests is the "the confirm landed"
   * fact. A reset clears it (a fresh world is a fresh session, the
   * latch's own per-process posture).
   */
  exitConfirmed: boolean
}

/** One `library_items` row in the mock store (§6.2 columns the UI can
 * reach): a heading or an instruction with its active variants. */
export type MockLibraryRow =
  | {
      kind: 'heading'
      id: string
      position: number
      headingLevel: 2 | 3 | 4 | 5 | 6
      title: string
      state: 'active'
      createdAt: string
      updatedAt: string
    }
  | {
      kind: 'instruction'
      id: string
      position: number
      title: string
      state: 'active' | 'hidden'
      /** The instruction's variants (§6.2 `instruction_variants`): the
       * seeded fixture set is all-active, the variant commands' own
       * soft deletes are the one source of `deleted` rows —
       * `libraryGet` serves the active subset (DB-012). */
      variants: MockVariantRow[]
      createdAt: string
      updatedAt: string
    }

/** One variant of a mock instruction row (the `VariantFixture` shape,
 * mutable — a UI test edits the row, exactly like the project rows).
 * The variant commands (T-329) extend the fixture shape with the
 * `instruction_variants` columns their wire DTO reaches: the §6.4
 * soft-delete state (the fixture set seeds none — the commands'
 * own deletes are the only source of `deleted` rows), and the DB-002
 * dates (one second per position, plus the variant's own index —
 * deterministic within a reset, distinct per row). */
export type MockVariantRow = {
  id: string
  name: string
  content: string
  isMain: boolean
  state: 'active' | 'deleted'
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

/** One `project_instructions` row in the mock store (§6.2, D-02/DB-012):
 * one of the three target shapes per project/instruction pair — a
 * variant, replace text, or MAIN-034's extend pair (base variant +
 * supplement). "Neither" stays unrepresentable in TypeScript too. */
export type MockAssignmentRow = {
  projectId: string
  instructionId: string
  target: AssignmentTargetWire
  createdAt: string
  updatedAt: string
}

/** One stored history row; the wire shape is already the table's shape. */
export type MockRevisionRow = RevisionRecordWire

/**
 * One `backup_records` row in the mock store (§6.2 columns the
 * `backups_list` wire reaches): the mutable twin of the store's
 * `BackupRecord` — the wire shape plus the scoping `projectId` the
 * wire deliberately omits (D-193: the project is the scope, not
 * per-row data). Ids and run ids derive from the project id (the
 * fixture world has no runs table — the wire row is the whole claim),
 * and the sizes are plain fixture numbers.
 */
export type MockBackupRecordRow = BackupCopyRecordWire & { projectId: string }

/** Maps a mock assignment row to the generated command DTO. */
export function toAssignmentRecord(row: MockAssignmentRow): AssignmentRecordWire {
  return {
    project_id: row.projectId,
    instruction_id: row.instructionId,
    target: row.target,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  }
}

/**
 * Maps a store row to the `projects_list` wire shape (MAIN-028 fields).
 * The verdict halves are row-decidable like the real read's functions
 * (one truth with the backend): `dirty` is DB-014's archived arm
 * (D-128), and the §5.7 watch pair + the SYS-010 notice read `false/
 * false/null` for every row OUTSIDE SYS-007's watch set (round 2's
 * P2-1, the unavailable half added by T-447) — an archived row, and
 * an active row whose folder this read serves unavailable — whatever
 * its own flags still say. The parity reason: the watch service
 * watches only ACTIVE, AVAILABLE projects, so a stored flag on an
 * unavailable row is a stale verdict from before the folder died (or
 * a test's hand-set fact), and the read decides the row half BEFORE
 * the cache exactly like production's `watch_verdict`/
 * `unwatched_reason` — a stale marking must not leak onto a column
 * that shows unavailable. `dirty` deliberately keeps the archived-
 * only arm: production's dirty verdict has no unavailable arm, so an
 * unavailable row keeps the service's last recorded dot. The row's
 * own flags stay untouched either way — the read cleans; the rows
 * remain the test-driven world state the mock watch passes classify
 * (watch-set rows only).
 */
/** Maps a store row to the one `ProjectDto` (T-632): every project
 * answer's row fields, nested extras — the mock twin of the Rust
 * `ProjectDto::from_store`. */
export function toProjectDto(row: MockProjectRow): ProjectDtoWire {
  return {
    id: row.id,
    name: row.name,
    label: row.label,
    color: row.color,
    description: row.description,
    path: row.path,
    added_via: row.addedVia,
    scheme: row.scheme,
    base_name: row.baseName,
    extra_local: { enabled: row.extraLocalEnabled, position: row.extraLocalPosition },
    extra_project: {
      enabled: row.extraProjectEnabled,
      position: row.extraProjectPosition,
    },
    state: row.state,
    archived_at: row.archivedAt,
    last_synced_at: row.lastSyncedAt,
    sort_order: row.sortOrder,
  }
}

export function toColumnEntry(row: MockProjectRow): ProjectColumnEntryWire {
  const archived = row.state === 'archived'
  const watched = !archived && row.available
  return {
    ...toProjectDto(row),
    available: row.available,
    unavailable_reason: row.unavailableReason,
    dirty: archived ? false : row.dirty,
    external_changed: watched ? row.externalChanged : false,
    file_deleted: watched ? row.fileDeleted : false,
    unwatched_reason: watched ? row.unwatchedReason : null,
  }
}

/** Maps a store row to the `added` payload of `project_add_manual`. */
export function toAddedProject(row: MockProjectRow): AddedProjectWire {
  return {
    ...toProjectDto(row),
    // The mock has no filesystem, so the write-access probe always answers
    // "writable" (`null`); the warning arms stay reachable in tests by
    // editing the row directly.
    write_access_warning: null,
  }
}

/** Maps an instruction row's variant to the `VariantRecord` wire shape
 * (the §7.10 variant commands' answer; snake_case fields like the other
 * DTOs — the instruction id comes from the owning row, the union
 * model's parent link). */
export function toVariantRecord(
  instruction: MockLibraryRow & { kind: 'instruction' },
  variant: MockVariantRow,
): VariantRecordWire {
  return {
    id: variant.id,
    instruction_id: instruction.id,
    name: variant.name,
    content: variant.content,
    is_main: variant.isMain,
    state: variant.state,
    created_at: variant.createdAt,
    updated_at: variant.updatedAt,
    deleted_at: variant.deletedAt,
  }
}

// ---------------------------------------------------------------------------
// The §7.10 `state://project-availability` source (T-246): the mock twin
// of the backend's check pass (`availability::recheck_and_emit`, D-112).
// The bus lives in `./events`; this is the seam that feeds it — the mock
// has no filesystem to probe, so tests and fixtures state the verdicts
// and the seam computes the diff exactly as the backend's session cache
// does: against a per-session verdict cache (not the rows), where a
// project never probed this session diffs against the implicit
// `(available, no reason)` baseline. The rows are the served state alone
// (`projects_list` maps from them). Known limit, deliberate: the backend
// prunes a project's cache entry when it leaves the active list, while
// the mock's cache is replaced only by `resetMockState` — the
// project-row-mutating mock commands (`projectAddManual`/`scanCommit`
// append rows, `projectsReorder` renumbers `sort_order`, `syncRun`
// stamps and clears `dirty`/the §5.7 markings) never touch the cache,
// so a mutated row keeps its recorded verdict until an explicit probe
// of an active row or a reset.
// ---------------------------------------------------------------------------

/** The unavailable-reason spellings the wire can carry (single-sourced
 * in the backend's `Verdict::probe` plus `probe_timed_out`, the
 * per-project probe-budget expiry — T-606 at the availability service,
 * T-700 at the `projects_list` read; mirrored here so a mock verdict
 * cannot invent one). */
export type MockUnavailableReason =
  'missing' | 'not_a_directory' | 'not_readable' | 'no_git_entry' | 'probe_timed_out'

/**
 * One probe verdict for [`applyMockAvailability`]. An available folder
 * carries no reason — the union makes "available with a reason"
 * unrepresentable, which maps onto the wire's `unavailable_reason: null`.
 */
export type MockAvailabilityVerdict =
  | { projectId: string; available: true }
  | { projectId: string; available: false; unavailableReason: MockUnavailableReason }

/** The verdict pair the session cache records for one probed project. */
type RecordedVerdict = { available: boolean; reason: string | null }

/**
 * The implicit baseline for a project never probed this session (D-112):
 * `(available, no reason)` — a healthy first check emits nothing, and a
 * project first probed while its folder is gone IS a change.
 */
const NEVER_PROBED: RecordedVerdict = { available: true, reason: null }

/** The session verdict cache — the mock twin of the backend's
 * `AvailabilityState`; replaced wholesale by `resetMockState`. */
let availabilityCache = new Map<string, RecordedVerdict>()

/**
 * Applies new availability verdicts the way the backend's check pass does
 * (D-112: `availability::recheck_and_emit`) and broadcasts the §7.10
 * `state://project-availability` event over [`mockEventBus`] — returning
 * the emitted diff, or `null` when nothing changed (the event is never
 * emitted with an empty diff).
 *
 * Semantics, mirroring the backend's session diff cache:
 * - the diff is against the SESSION cache, not the row: a project never
 *   probed this session (since the last `resetMockState`) counts as
 *   `(available, no reason)` — D-112's baseline rule, so a healthy first
 *   check is silent while a first probe of a gone folder is a change;
 * - the pass is all-or-nothing: an unknown project id throws before any
 *   verdict is applied, cached, or emitted (a half-applied pass that
 *   emits nothing is exactly the divergence the backend's at-least-once
 *   rule exists to prevent);
 * - a project listed twice keeps its LAST verdict, and a mid-pass revert
 *   leaves no change entry — the diff is the pass's net effect, the one
 *   comparison the backend makes against its cache;
 * - changes are contradictions only: a flip in either direction, or a
 *   new reason on a project that stays unavailable;
 * - changes are ordered by `sort_order` (probe order) and emitted as ONE
 *   event per call, like one backend pass;
 * - only ACTIVE rows are probed (the backend's pass reads the active
 *   list): a verdict for an archived project is skipped, not recorded;
 * - verdicts are recorded on the cache and the rows, so `projects_list`
 *   reads them back.
 */
export function applyMockAvailability(
  verdicts: readonly MockAvailabilityVerdict[],
): ProjectAvailabilityEventWire | null {
  const rows = mockState().projects
  const byId = new Map(rows.map((row) => [row.id, row]))
  // Phase 1 — validate the whole pass before any side effect: a bad id
  // throws with the store and the cache untouched.
  for (const verdict of verdicts) {
    if (!byId.has(verdict.projectId)) {
      throw new Error(`applyMockAvailability: unknown project id ${verdict.projectId}`)
    }
  }
  // Phase 2 — the pass's net verdict per active project (last verdict
  // per id wins; archived rows are not probed).
  const net = new Map<string, MockAvailabilityVerdict>()
  for (const verdict of verdicts) {
    if (byId.get(verdict.projectId)!.state === 'active') net.set(verdict.projectId, verdict)
  }
  // Phase 3 — diff against the session cache, then record: every probed
  // verdict is recorded (a confirming probe updates the cache like the
  // backend's), and only contradictions become change entries.
  const changedRows: MockProjectRow[] = []
  for (const [projectId, verdict] of net) {
    const row = byId.get(projectId)!
    const recorded = availabilityCache.get(projectId) ?? NEVER_PROBED
    const isChange =
      verdict.available !== recorded.available ||
      (!verdict.available && verdict.unavailableReason !== recorded.reason)
    availabilityCache.set(projectId, {
      available: verdict.available,
      reason: verdict.available ? null : verdict.unavailableReason,
    })
    row.available = verdict.available
    row.unavailableReason = verdict.available ? null : verdict.unavailableReason
    if (isChange) changedRows.push(row)
  }
  if (changedRows.length === 0) return null
  changedRows.sort((a, b) => a.sortOrder - b.sortOrder)
  const event: ProjectAvailabilityEventWire = {
    changes: changedRows.map((row) => ({
      project_id: row.id,
      available: row.available,
      unavailable_reason: row.unavailableReason,
    })),
  }
  mockEventBus.emit('state://project-availability', event)
  // The watch service's availability listener (D-137's
  // `listen_availability`): every availability diff drops a `Refresh`
  // permit, so the watch set follows folders that die and return. The
  // mock's permit is the coalescing latch below — one deferred full
  // pass per burst, the P3-5 fix's semantics (D-298 reading 2).
  armMockFileWatchRefresh()
  return event
}

// ---------------------------------------------------------------------------
// The §7.10 `state://file-changed` source (T-261/D-298): the mock twin of
// the backend's target-file watch service (`file_watch.rs`, D-137). The
// mock has no filesystem to watch or re-read, so the §5.7 row flags
// (`externalChanged`/`fileDeleted`) are the world state — the same
// test-driven rows `toColumnEntry` serves (reading 3): a pass derives its
// verdicts from what it is handed (the partial twin) or from the rows
// (the full twin), diffs them against a per-session verdict cache, and
// broadcasts over [`mockEventBus`]. The diff contract is D-112's shape,
// third instance, verbatim (D-137's module docs): the clean baseline for
// a project never classified this session, contradictions in both
// directions, empty diffs silent, record-then-emit (the backend
// records only after a SUCCESSFUL emit — at-least-once; the in-memory
// emit has no failure arm, so the mock inverts the order deliberately
// and the retry arm has no mock analogue — D-298 reading 5),
// changes ordered by `sort_order`, out-of-set rows skipped by a partial
// pass and pruned by a full one.
//
// The seams are the Backend-side injection the consumer tests use
// (D-137's follow-up 7, frontend half): subscribe through
// `mockEvents.stateFileChanged.on` (the `watchX({ onFileChanged })`
// options idiom), drive the world through these two passes —
// `applyMockFileWatch` stands in for the debounced watch deliveries,
// `runMockFileWatchRefresh` for every full-pass trigger (startup, the
// availability listener, the after-sync seam, the SYS-010 `Backend`
// degrade — the real `Refresh` command serves them all and "the service
// cannot tell them apart").
//
// Recorded approximation, CLOSED (D-298 reading 6b, wired by T-423):
// the mock `syncRun` clears the written rows' §5.7 flags and dirty
// verdicts directly and — the after-sync seam's twin — publishes both
// cleanings itself: a full watch pass (`runMockFileWatchRefresh`) and
// a dirty recalc pass (`runMockDirtyRecalc`) run inside the command,
// the way the real pipeline awaits `refresh_after_sync` and
// `recalc_and_emit` before its answer resolves.
// ---------------------------------------------------------------------------

/** One handed watch verdict for [`applyMockFileWatch`]. The flags are
 * the §5.7 verdict pair as the row carries them (`externalChanged`/
 * `fileDeleted`); both booleans are the wire's own shape
 * (`ProjectFileChange`), so no state is unrepresentable here — the
 * classifier's mutual exclusivity is the real backend's construction
 * over file facts, not the mock's (D-298 reading 3). */
export type MockFileWatchVerdict = {
  projectId: string
  externalChanged: boolean
  fileDeleted: boolean
}

/** The verdict pair the session cache records for one classified
 * project. */
type RecordedWatchVerdict = { externalChanged: boolean; fileDeleted: boolean }

/**
 * The implicit baseline for a project never classified this session
 * (D-137): clean — the startup pass reports exactly the projects found
 * modified or deleted, and an all-healthy world is silent.
 */
const NEVER_WATCHED: RecordedWatchVerdict = { externalChanged: false, fileDeleted: false }

/** The session verdict cache — the mock twin of the backend's
 * `FileWatchState`; replaced wholesale by `resetMockState`. */
let fileWatchCache = new Map<string, RecordedWatchVerdict>()

/**
 * The shared pass half every pass ends with: the diff of the pass's
 * classified verdicts against the session cache (contradictions only),
 * the cache recorded with the event built (the backend records only
 * after a SUCCESSFUL emit — at-least-once; the in-memory emit has no
 * failure arm, so the mock records first and the retry arm has no mock
 * analogue), a FULL pass pruning its cache to the covered set (leavers
 * leave silently: their column shows unavailable/archived, and a later
 * return is a first observation against the clean baseline — D-137's
 * module contract), a partial pass never pruning (its covered set is
 * not the world). Returns the event, or `null` for an empty diff (the
 * event is never emitted with an empty `changes`); the caller emits.
 */
function settleWatchPass(
  classified: Map<string, RecordedWatchVerdict>,
  fullPass: boolean,
): FileChangedEventWire | null {
  const byId = new Map(mockState().projects.map((row) => [row.id, row]))
  const changedRows: MockProjectRow[] = []
  for (const [projectId, verdict] of classified) {
    const recorded = fileWatchCache.get(projectId) ?? NEVER_WATCHED
    if (
      verdict.externalChanged !== recorded.externalChanged ||
      verdict.fileDeleted !== recorded.fileDeleted
    ) {
      changedRows.push(byId.get(projectId)!)
    }
  }
  let event: FileChangedEventWire | null = null
  if (changedRows.length > 0) {
    changedRows.sort((a, b) => a.sortOrder - b.sortOrder)
    event = {
      changes: changedRows.map((row) => ({
        project_id: row.id,
        external_changed: classified.get(row.id)!.externalChanged,
        file_deleted: classified.get(row.id)!.fileDeleted,
      })),
    }
  }
  for (const [projectId, verdict] of classified) {
    fileWatchCache.set(projectId, { ...verdict })
  }
  if (fullPass) {
    for (const projectId of [...fileWatchCache.keys()]) {
      if (!classified.has(projectId)) fileWatchCache.delete(projectId)
    }
  }
  return event
}

/**
 * Applies new target-file watch verdicts the way the backend's debounced
 * partial pass does (`refresh_pass` with an affected set) and broadcasts
 * the §7.10 `state://file-changed` event over [`mockEventBus`] —
 * returning the emitted diff, or `null` when nothing changed (the event
 * is never emitted with an empty diff).
 *
 * Semantics, mirroring the backend's pass:
 * - the verdicts are handed, not probed — a test stands in for the fs
 *   watch deliveries the way [`applyMockAvailability`]'s caller stands
 *   in for the folder probes;
 * - the pass is all-or-nothing: an unknown project id throws before any
 *   verdict is applied, cached, or emitted (the availability twin's
 *   rule);
 * - only rows IN the watch set are classified (SYS-007: active and
 *   available): a verdict for an archived or unavailable row is
 *   skipped — no row write, no cache write, no prune (a partial pass
 *   never prunes; the stale entry waits for the next full pass);
 * - a project listed twice keeps its LAST verdict;
 * - every classified verdict is written to the row, so
 *   `projects_list` reads back what the event said (MAIN-028's
 *   agree-rule) and recorded into the cache;
 * - changes are ordered by `sort_order` and emitted as ONE event per
 *   call, like one backend pass.
 */
export function applyMockFileWatch(
  verdicts: readonly MockFileWatchVerdict[],
): FileChangedEventWire | null {
  const rows = mockState().projects
  const byId = new Map(rows.map((row) => [row.id, row]))
  // Phase 1 — validate the whole pass before any side effect: a bad id
  // throws with the rows and the cache untouched.
  for (const verdict of verdicts) {
    if (!byId.has(verdict.projectId)) {
      throw new Error(`applyMockFileWatch: unknown project id ${verdict.projectId}`)
    }
  }
  // Phase 2 — the pass's net verdict per in-set row (last verdict per
  // id wins; archived and unavailable rows are outside the watch set).
  const classified = new Map<string, RecordedWatchVerdict>()
  for (const verdict of verdicts) {
    const row = byId.get(verdict.projectId)!
    if (row.state !== 'active' || !row.available) continue
    classified.set(verdict.projectId, {
      externalChanged: verdict.externalChanged,
      fileDeleted: verdict.fileDeleted,
    })
  }
  // Phase 3 — the rows take the handed verdicts (the world moves with
  // the wire, like the availability twin's rows), then the shared diff
  // half.
  for (const [projectId, verdict] of classified) {
    const row = byId.get(projectId)!
    row.externalChanged = verdict.externalChanged
    row.fileDeleted = verdict.fileDeleted
  }
  const event = settleWatchPass(classified, false)
  if (event) mockEventBus.emit('state://file-changed', event)
  return event
}

/**
 * Runs one FULL watch pass (`refresh_pass` without an affected set) and
 * broadcasts the §7.10 `state://file-changed` event over
 * [`mockEventBus`] — returning the emitted diff, or `null` when the
 * world is already recorded (the event is never emitted with an empty
 * diff).
 *
 * The real full pass re-derives every verdict from the filesystem; the
 * mock has no filesystem, so the rows' own §5.7 flags ARE the world and
 * the pass classifies every active+available row from them. The trigger
 * is the caller's: the real service's full passes (startup, the
 * availability listener's `Refresh` permit, the after-sync seam, the
 * SYS-010 `Backend` degrade) all ride one command the service cannot
 * tell apart, and this seam is that command — the world moved (a sync
 * cleared the markings, a test edited the rows, a folder returned) and
 * one pass reports every contradiction it finds. A full pass prunes the
 * cache to its covered set: a row that left the watch set (archived,
 * unavailable) loses its entry silently, and its later return is a
 * first observation against the clean baseline.
 */
export function runMockFileWatchRefresh(): FileChangedEventWire | null {
  const classified = new Map<string, RecordedWatchVerdict>()
  for (const row of mockState().projects) {
    if (row.state !== 'active' || !row.available) continue
    classified.set(row.id, {
      externalChanged: row.externalChanged,
      fileDeleted: row.fileDeleted,
    })
  }
  const event = settleWatchPass(classified, true)
  if (event) mockEventBus.emit('state://file-changed', event)
  return event
}

/**
 * The availability trigger's refresh-pending latch — the mock twin of
 * D-137's round-1 P3-5 fix (`refresh_pending` `AtomicBool`: set by the
 * listener, cleared by the service, a `Refresh` pushed only on
 * false→true). Arming while a pass is pending collapses into it: a
 * burst of availability diffs yields ONE deferred full pass that
 * observes the rows as of the pass — last-wins, and nothing a trigger
 * knew is lost, because the pass re-derives the whole world. The pass
 * rides a macrotask (the real permit is consumed by the service task
 * after the delivery, outside any microtask fold — the house settle
 * idiom drains macrotask yields), and [`resetMockState`] disarms a
 * pending pass so a stale timer can never fire into a fresh world.
 */
let fileWatchRefreshTimer: ReturnType<typeof setTimeout> | null = null

function armMockFileWatchRefresh(): void {
  if (fileWatchRefreshTimer !== null) return
  fileWatchRefreshTimer = setTimeout(() => {
    fileWatchRefreshTimer = null
    runMockFileWatchRefresh()
  }, 0)
}

function disarmMockFileWatchRefresh(): void {
  if (fileWatchRefreshTimer !== null) {
    clearTimeout(fileWatchRefreshTimer)
    fileWatchRefreshTimer = null
  }
}

// ---------------------------------------------------------------------------
// The dirty recalculation service's mock twin (T-423; the D-121 lineage —
// `dirty_recalc.rs`, the §7.10 `state://dirty` source DB-022 names).
//
// The real service hashes every active project's managed text, decides
// dirty (DB-021: the stored hash differs), and diffs against its verdict
// cache over the CLEAN baseline: a project never observed counts clean,
// the startup pass reports exactly the dirty ones (OUT-013's warning —
// every dirty project IS a change; a fully-clean pass is silent), later
// contradictions arrive in both directions (dirty → clean after a sync
// included — MAIN-028's dot must clear), empty diffs are silent, and the
// cache prunes WITHOUT emitting for projects that leave the set (an
// archived project has no column to mark — the sync store's cited
// no-emit rule). The mock has no hashes and no library text, so the
// rows' own `dirty` flags ARE the verdicts — the D-298 reading-3 posture
// (the flags are the test-driven world), extended to this twin: no mock
// command writes the verdict either (the real mutations don't — the
// SERVICE derives it; the mock's derivation input is absent).
//
// The three triggers mirror the service's:
// - the commit seam: the mock twin of the table-scoped commit hook
//   (T-637/D-625) — a build-input row mutation (`projects`,
//   `library_items`, `instruction_variants`, `project_instructions`,
//   `db::BUILD_INPUT_TABLES`) in `./commands` arms the debounced pass;
//   bookkeeping writes (the journal, settings, exclusions, revisions,
//   the sync-run memory) and verified no-ops stay silent. The debounce
//   is the capacity-1
//   latch + one macrotask (the 150 ms floor unmodelled, the D-298
//   reading-2 spelling: the mock models the fix's semantics, not the
//   delay), so a burst of mutations yields ONE pass that observes the
//   rows as of the pass.
// - the after-sync seam: `syncRun` runs the pass itself beside the watch
//   pass (§9.4 phase 4 step 5's awaited `recalc_and_emit`).
// - the startup pass: stays a test-driven seam — `runMockDirtyRecalc()`
//   called by the consumer's test stands in for the spawn (the watch
//   twin's posture, D-298's startup pin); `resetMockState` disarms a
//   pending debounced pass so a stale timer never fires into a fresh
//   world.
//
// The diff contract is D-112's shape over the clean baseline, with the
// same deliberate record-then-emit inversion the watch twin carries
// (the in-memory emit has no failure arm — D-298 reading 5). The pass
// reads ACTIVE rows only, availability irrelevant (DB-020 hashes the
// assembled managed text — no filesystem read), archived rows outside
// the pass entirely; changes ordered by `sort_order`; one event per
// pass, never an empty `changes`.
// ---------------------------------------------------------------------------

/**
 * The session dirty-verdict cache — the mock twin of the recalc
 * service's `DirtyState`; replaced wholesale by `resetMockState`. The
 * value is the boolean verdict alone (the wire's `ProjectDirtyChange`
 * carries `project_id` + `dirty`); a project absent from the map sits
 * on the clean baseline.
 */
let dirtyVerdictCache = new Map<string, boolean>()

/** The implicit baseline for a project never observed (D-121): clean. */
const NEVER_DIRTY = false

/**
 * The shared pass half every pass ends with: the diff of the pass's
 * verdicts against the session cache (contradictions only), the cache
 * recorded with the event built (record-then-emit — see the section
 * header), and the prune of the cache to the covered set (leavers
 * leave silently — an archived project is pruned without an event, the
 * recalc service's own no-emit rule). The dirty service has no partial
 * pass (D-121: the chunks are internal batching), so unlike the watch
 * twin's `settleWatchPass` there is no partial/full switch — every
 * dirty pass is full. Returns the event, or `null` for an empty diff
 * (the event is never emitted with an empty `changes`); the caller
 * emits.
 */
function settleDirtyPass(classified: Map<string, boolean>): DirtyEventWire | null {
  const byId = new Map(mockState().projects.map((row) => [row.id, row]))
  const changedRows: MockProjectRow[] = []
  for (const [projectId, verdict] of classified) {
    if ((dirtyVerdictCache.get(projectId) ?? NEVER_DIRTY) !== verdict) {
      changedRows.push(byId.get(projectId)!)
    }
  }
  let event: DirtyEventWire | null = null
  if (changedRows.length > 0) {
    changedRows.sort((a, b) => a.sortOrder - b.sortOrder)
    event = {
      changes: changedRows.map((row) => ({
        project_id: row.id,
        dirty: classified.get(row.id)!,
      })),
    }
  }
  for (const [projectId, verdict] of classified) {
    dirtyVerdictCache.set(projectId, verdict)
  }
  for (const projectId of [...dirtyVerdictCache.keys()]) {
    if (!classified.has(projectId)) dirtyVerdictCache.delete(projectId)
  }
  return event
}

/**
 * Runs one FULL dirty recalculation pass (`recalc_and_emit`'s twin) and
 * broadcasts the §7.10 `state://dirty` event over [`mockEventBus`] —
 * returning the emitted diff, or `null` when the world is already
 * recorded (the event is never emitted with an empty diff).
 *
 * The real pass re-derives every verdict from the hashes; the mock has
 * no hashes, so the rows' own `dirty` flags ARE the verdicts and the
 * pass classifies every active row from them (archived rows outside the
 * pass — the no-emit rule; unavailable-but-active rows classified like
 * any other — the verdict is over the managed text, not the folder).
 * The trigger is the caller's: the startup pass, the after-sync seam
 * (the `syncRun` command calls this itself) and the test standing in
 * for the spawned service all ride this one seam, exactly like the
 * watch twin's `runMockFileWatchRefresh` (the service cannot tell its
 * full passes apart).
 */
export function runMockDirtyRecalc(): DirtyEventWire | null {
  const classified = new Map<string, boolean>()
  for (const row of mockState().projects) {
    if (row.state !== 'active') continue
    classified.set(row.id, row.dirty)
  }
  const event = settleDirtyPass(classified)
  if (event) mockEventBus.emit('state://dirty', event)
  return event
}

/**
 * The commit seam's debounce latch — the mock twin of D-121's
 * capacity-1 bus (`Trigger::Commit` slept 150 ms on; a full channel
 * swallowed the next `try_send`, and that WAS the coalescing): arming
 * while a pass is pending collapses into it, so a burst of committed
 * mutations yields ONE deferred pass that observes the rows as of the
 * pass (last-wins — nothing a trigger knew is lost, because the pass
 * re-derives the whole world). The pass rides a macrotask (the house
 * settle idiom drains macrotask yields; the 150 ms floor is not
 * modelled — the D-298 reading-2 posture), and [`resetMockState`]
 * disarms a pending pass so a stale timer can never fire into a fresh
 * world.
 */
let dirtyRecalcTimer: ReturnType<typeof setTimeout> | null = null

/**
 * Arms the debounced dirty pass — the commit seam's debounce latch.
 * Called at the mock's build-input row mutation points in `./commands`
 * (the table-scoped hook's twin, T-637/D-625); bookkeeping-only writes
 * and verified no-ops leave it unarmed. Exported for those call sites
 * alone; consumer tests drive the world through mutations or
 * [`runMockDirtyRecalc`] directly.
 */
export function armMockDirtyRecalc(): void {
  if (dirtyRecalcTimer !== null) return
  dirtyRecalcTimer = setTimeout(() => {
    dirtyRecalcTimer = null
    runMockDirtyRecalc()
  }, 0)
}

function disarmMockDirtyRecalc(): void {
  if (dirtyRecalcTimer !== null) {
    clearTimeout(dirtyRecalcTimer)
    dirtyRecalcTimer = null
  }
}

/** Default write settings a new project copies from `default.*` (PRJ-012). */
function defaultsFromSettings(settings: SettingItem[]): {
  scheme: MockProjectScheme
  baseName: MockProjectBaseName
  extraLocalEnabled: boolean
  extraLocalPosition: MockHintPosition
  extraProjectEnabled: boolean
  extraProjectPosition: MockHintPosition
} {
  const valueOf = (key: string): unknown =>
    JSON.parse(settings.find((s) => s.key === key)?.value ?? 'null')
  const extraLocal = valueOf('default.extra_local') as {
    enabled: boolean
    position: MockHintPosition
  }
  const extraProject = valueOf('default.extra_project') as {
    enabled: boolean
    position: MockHintPosition
  }
  return {
    scheme: valueOf('default.scheme') as MockProjectScheme,
    baseName: valueOf('default.base_name') as MockProjectBaseName,
    extraLocalEnabled: extraLocal.enabled,
    extraLocalPosition: extraLocal.position,
    extraProjectEnabled: extraProject.enabled,
    extraProjectPosition: extraProject.position,
  }
}

/** Builds the initial rows from a fixture bundle. */
function rowsFromFixtures(
  bundle: ReturnType<typeof generateFixtures>,
  settings: SettingItem[],
): MockProjectRow[] {
  const defaults = defaultsFromSettings(settings)
  return bundle.projects.map((project: ProjectFixture, i) => ({
    id: project.id,
    path: `/home/dev/src/${project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    name: project.name,
    label: project.label,
    color: project.color,
    description: '',
    state: project.state === 'archived' ? 'archived' : 'active',
    // The §6.4 invariant's seeded half: an archived fixture row
    // carries a deterministic stamp (one day per index back from the
    // era's base — distinct per row, like the library rows' own
    // dates), an active one none. projectArchive/projectRestore
    // maintain it from here.
    archivedAt: project.state === 'archived' ? isoUtc(BASE_TS_MS - (i + 1) * DAY_MS) : null,
    addedVia: 'scan',
    sortOrder: i + 1,
    scheme: defaults.scheme,
    baseName: defaults.baseName,
    extraLocalEnabled: defaults.extraLocalEnabled,
    extraLocalPosition: defaults.extraLocalPosition,
    extraProjectEnabled: defaults.extraProjectEnabled,
    extraProjectPosition: defaults.extraProjectPosition,
    available: project.available,
    unavailableReason: project.unavailable_reason,
    dirty: project.dirty,
    externalChanged: project.external_changed,
    fileDeleted: project.file_deleted,
    unwatchedReason: project.unwatched_reason,
    lastSyncedAt: project.last_synced_at,
    // The sync stand-in's row facts start neutral: no D-25 trigger,
    // no matched target, no refused write — a fresh world syncs clean
    // (the fixtures' own posture: the flags are test-driven state).
    emptyBuildOverNonEmptyFile: false,
    targetMatchesBuild: false,
    writeFails: false,
  }))
}

/** Maps a fixture row to the `exclusions_list` wire shape. */
function toExclusionEntry(row: ExclusionFixture): ExclusionEntry {
  return {
    id: row.id,
    path: row.path,
    path_key: row.pathKey,
    reason: row.reason,
    created_at: row.createdAt,
  }
}

/** Maps a mock backup-record row to the `backups_list` wire shape
 * (the store row keeps the scoping key the wire deliberately omits —
 * D-193's ruling: the project is the scope, not per-row data). */
export function toBackupCopyRecord(row: MockBackupRecordRow): BackupCopyRecordWire {
  return {
    id: row.id,
    sync_run_id: row.sync_run_id,
    source_path: row.source_path,
    backup_path: row.backup_path,
    size_bytes: row.size_bytes,
    status: row.status,
    created_at: row.created_at,
  }
}

/**
 * Builds the deterministic per-project backup-record rows (T-125,
 * BKP-004): one row per §6.2 CHECK status on a fixed timeline, oldest
 * to newest — the run-orphaned `discarded` row (§6.4's run cleanup
 * swept its run, hence the `null` link), the `missing` copy, the
 * limit-`pruned` row, the live `ok` copy. Stamps sit in the fixture
 * era (one second per row, offset past every other table's slots),
 * ids and run ids derive from the project id, and the sizes are plain
 * distinct fixture numbers. Every project gets its history — the
 * read is state-agnostic (DB-014), archived rows included.
 */
function backupRecordsFromProjects(projects: readonly MockProjectRow[]): MockBackupRecordRow[] {
  const rows: MockBackupRecordRow[] = []
  projects.forEach((project, projectIndex) => {
    const slug = project.path.split('/').pop() ?? 'project'
    const statuses: BackupCopyRecordWire['status'][] = ['discarded', 'missing', 'pruned', 'ok']
    statuses.forEach((status, n) => {
      const stamp = isoUtc(BASE_TS_MS + (300 + projectIndex * 4 + n) * 1000)
      rows.push({
        id: `${project.id}-bak-${n}`,
        // The oldest row's run was swept by the §6.4 cleanup: the FK's
        // SET NULL leaves the honest `null` link.
        sync_run_id: n === 0 ? null : `${project.id}-run-${n}`,
        source_path: `${project.path.replace(/\/$/, '')}/AGENTS.md`,
        // The §5.5 layout name with its compact UTC stamp derived from
        // the row's own DB-002 stamp (BKP-001's `YYYYMMDDTHHMMSSmmmZ`
        // shape), so the name and the record agree about when the copy
        // was made — the store module's invariant, mock twin.
        backup_path: `backups/${project.id}__${slug}/AGENTS.md.${compactStamp(stamp)}.${`${n}`.padStart(8, '0')}.bak`,
        size_bytes: 64 * (n + 1),
        status,
        created_at: stamp,
        projectId: project.id,
      })
    })
  })
  return rows
}

/**
 * The §5.5 backup name's compact UTC stamp (BKP-001:
 * `YYYYMMDDTHHMMSSmmmZ`), derived from the row's DB-002 stamp —
 * the mock twin of the core builder's time component, so the
 * name and the record never disagree about the copy's instant.
 */
function compactStamp(stamp: string): string {
  return stamp.replace(/[-:.]/g, '')
}

let state: MockState | undefined

/**
 * The mock store. Lazily initialized on first access (set L is expensive;
 * a test that never touches IPC data must not pay for it) from the profile
 * selected by `VITE_IPC_FIXTURES` (set S by default).
 */
export function mockState(): MockState {
  if (!state) {
    state = resetMockState(parseFixtureProfile(import.meta.env.VITE_IPC_FIXTURES))
  }
  return state
}

/**
 * The mock's deterministic settled feed verdict (no network/feed):
 * `package.json`'s own version, nothing announced. The ONE spelling
 * the update commands share — `updateCheck`'s completed arm and the
 * startup sim's default state are the same fact, so they cannot
 * disagree (the real `current_version`'s one-source rule).
 */
export function settledUpToDateUpdate(): UpdateCheckResultWire {
  return {
    available: false,
    current_version: appVersion,
    version: null,
    notes: null,
  }
}

/**
 * Drives the startup-check sim's settled state (T-394): the mock twin
 * of the backend's `UpdateStartupState::set` — a test stands in for
 * the session tail that publishes the real verdict. The value is the
 * wire union verbatim, so an invented literal cannot compile; the
 * command serves whatever was last set (it never advances the state
 * itself).
 */
export function setMockStartupUpdateStatus(status: UpdateStartupStatusWire): void {
  mockState().startupUpdateStatus = status
}

/**
 * Drives the update card's staged check verdict (T-211): the mock twin
 * of the stable feed announcing a release — `updateCheck` serves the
 * value VERBATIM, so the About card's available arm renders exactly the
 * version/notes the test stages (UPD-002/REL-002's render-from-the-wire
 * rule). `null` restores the settled up-to-date verdict (the default
 * the undriven world answers).
 */
export function setMockUpdateCheckVerdict(result: UpdateCheckResultWire | null): void {
  mockState().updateCheckVerdict = result
}

/**
 * Drives the `db-backups/` listing the recovery screen reads (T-219):
 * replaces the whole `db_backups_list` answer's source array. The
 * empty array is the honest empty folder (the AC's empty-copies
 * state); removing a SERVED copy between render and send stages the
 * stale-screen world the real command answers with its typed
 * `errors.validation` refusal (a copy that vanished — the failed
 * restore's envelope the AC names). `resetMockState` restores the
 * fixture list. The order is the caller's: the command sorts by
 * `modified_utc` newest-first on serve, exactly like the real read.
 */
export function setMockDbBackups(backups: DbBackupInfo[]): void {
  mockState().backups = backups
}

/**
 * Drives the `db_verify` answer (§6.3/§7.10, T-210): replaces the
 * whole invariant-violations list the diagnostics section's check
 * serves. The seeded default is the honest empty list (the mock's
 * in-memory store is the healthy world — no second database exists to
 * corrupt); tests stage a violated world verbatim, so the section's
 * display pins the DTO's own facts (the staged rows ARE the wire).
 * `resetMockState` restores the empty (healthy) world.
 */
export function setMockDbViolations(violations: DbVerifyViolationWire[]): void {
  mockState().dbViolations = violations
}

/**
 * Replaces the store with fresh data for a profile. Tests call this in
 * `beforeEach` to pin their own small worlds.
 */
export function resetMockState(profile: FixtureProfile): MockState {
  const bundle = generateFixtures(profile)
  const settings = DEFAULT_SETTINGS.map((s) => ({ ...s }))
  const projects = rowsFromFixtures(bundle, settings)
  const next: MockState = {
    projects,
    settings,
    activity: generateActivityEntries(bundle.projects, profile),
    backups: generateDbBackups(profile),
    dbViolations: [],
    exclusions: bundle.exclusions.map(toExclusionEntry),
    library: bundle.library.map((item) =>
      item.kind === 'heading'
        ? {
            kind: 'heading' as const,
            id: item.id,
            position: item.position,
            headingLevel: item.headingLevel,
            title: item.title,
            state: 'active' as const,
            // DB-002 dates, one second per position: deterministic
            // within a reset, distinct per row.
            createdAt: isoUtc(BASE_TS_MS + item.position * 1000),
            updatedAt: isoUtc(BASE_TS_MS + item.position * 1000),
          }
        : {
            kind: 'instruction' as const,
            id: item.id,
            position: item.position,
            title: item.title,
            state: item.state,
            variants: item.variants.map((variant, index) => ({
              ...variant,
              state: 'active' as const,
              deletedAt: null,
              // The variant's own dates: one second per position plus
              // its index — distinct per row, inside the same
              // deterministic era.
              createdAt: isoUtc(BASE_TS_MS + (item.position + 1) * 1000 + index),
              updatedAt: isoUtc(BASE_TS_MS + (item.position + 1) * 1000 + index),
            })),
            createdAt: isoUtc(BASE_TS_MS + item.position * 1000),
            updatedAt: isoUtc(BASE_TS_MS + item.position * 1000),
          },
    ),
    assignments: bundle.assignments.map((assignment, index) => {
      const stamp = isoUtc(BASE_TS_MS + index * 1000)
      return {
        projectId: assignment.projectId,
        instructionId: assignment.instructionId,
        target: { kind: 'variant' as const, value: assignment.variantId },
        createdAt: stamp,
        updatedAt: stamp,
      }
    }),
    revisions: [],
    backupRecords: backupRecordsFromProjects(projects),
    nextActivityId: 1_000_000,
    scanning: false,
    scanCancelled: false,
    // A fresh world is a fresh session: no scan completed yet, so the
    // commit admits nothing.
    scanFindings: [],
    // No mock run completed yet: the sync reads answer the cold-start
    // facts (`noRuns`, no success time — the seeded world has no run
    // rows, and the stand-in's memory starts empty with it).
    lastSyncRun: null,
    lastSyncSuccessAt: null,
    // No run is live in a fresh world: the flag guard, the cancel
    // latch and the point-of-no-return mark all start clear (T-394).
    syncing: false,
    syncCancelled: false,
    syncPastNoReturn: false,
    // No update check is live either (T-394), and the startup sim
    // answers its settled deterministic verdict — the same fact
    // `updateCheck` answers, so the two updaters cannot disagree.
    updateChecking: false,
    updateCheckCancelled: false,
    startupUpdateStatus: {
      status: 'completed',
      result: settledUpToDateUpdate(),
    },
    // The feed has announced nothing (the settled verdict above), so
    // the confirmed install's honest re-check answer is up-to-date.
    installFindsUpdate: false,
    // The update card's staged world (T-211): no verdict is driven (the
    // settled up-to-date fact answers) and no failure is staged — the
    // undriven world is the world every pre-existing pin was written in.
    updateCheckVerdict: null,
    updateCheckFails: false,
    updateInstallFails: false,
    // The export dialog's cancel stand-in starts unconsumed.
    backupExportCancelled: false,
    // No close was confirmed in a fresh world (the latch's per-process
    // posture mirrored: the fresh session starts unconfirmed).
    exitConfirmed: false,
  }
  // A fresh world is a fresh session: no project has been probed yet, so
  // the availability cache restarts from the D-112 baseline, the watch
  // verdicts restart from the clean baseline (D-137), the dirty verdicts
  // restart from the clean baseline (D-121), and pending
  // availability-triggered and commit-seam passes are disarmed — a stale
  // timer must never fire into a fresh world.
  state = next
  availabilityCache = new Map()
  fileWatchCache = new Map()
  dirtyVerdictCache = new Map()
  disarmMockFileWatchRefresh()
  disarmMockDirtyRecalc()
  return next
}

// Runtime-added rows need ids the fixtures never generated. UUIDv7-shaped
// from the wall clock plus a monotonic counter: uniqueness by construction
// within a session, without pulling `crypto` in (and without touching the
// seeded PRNG, which must stay fixture-deterministic).
let runtimeCounter = 0
/** A fresh UUIDv7-shaped id for a row created at runtime (not a fixture). */
export function freshRowId(nowMs: number = Date.now()): string {
  runtimeCounter += 1
  const safeNow = Math.max(0, Math.floor(nowMs))
  const tsHi = Math.floor(safeNow / 2 ** 32)
  const tsLo = safeNow % 2 ** 32
  const ts = (tsHi.toString(16).padStart(4, '0') + tsLo.toString(16).padStart(8, '0')).slice(-12)
  const ctr = runtimeCounter.toString(16).padStart(8, '0') + '0000000000'
  const hex = ts + '7' + ctr.slice(0, 3) + 'a' + ctr.slice(3)
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-')
}

export { defaultsFromSettings }
