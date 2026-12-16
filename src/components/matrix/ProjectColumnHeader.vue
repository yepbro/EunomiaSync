<script setup lang="ts">
// One project column header (T-364, MAIN-028, MAIN-033, UI-023): the
// internals of the mock-up's `th.c-proj` (docs/prototype/index.html
// 199–363) as a component — the color chip, the short label, the full
// name in the tooltip and an sr-only span, the per-status sub-line
// (icon + short text, or the short last-sync time on a clean column),
// and the header icon cluster app.js injects (edit, file preview, the
// "⋮" column menu — app.js 5079–5121; glyphs inlined as the ICONS
// markup facts). The "⋮" opens the column menu through the matrix's
// ONE floating-layer owner (T-368, useFloatingLayer via
// provide/inject): the header holds NO layer state — the
// aria-expanded fact derives from the owner state's trigger.
// BARE-MOUNT FALLBACK (D-294 reading 3): without a provider this
// header falls back to the same module singleton and renders its own
// MatrixFloatingLayer instance (the DEV showcases and the component
// specs mount headers bare); under the frame's provider the fallback
// stays dormant and the frame's single host renders the layer. The
// menu's select actions travel through the payload's onSelect seam;
// the routed ones write (the bulk pair, T-184; the column-order pair,
// T-179) or read (the file-preview window, T-359 — the app-level
// registry's 'projects.preview' kind, live with the served id).
// THE COLUMN BULK PAIR (T-184, §7.4/UI-010/MAIN-007, D-324): the two
// items' flow is HERE — the header is the flow's owner. The served
// seam is the optional `projectId` prop (the cell's exact posture):
// unfed (a bare mount — the seed demo's `Project` carries no id) both
// items stay inert through the guard; fed (the store feed since
// T-511), the arm derives the visible, affected set over the
// library store's served tree and the ui owner's members (READ-ONLY),
// opens the SHARED BulkConfirmDialog at 10+ affected (UI-010: the
// count rides the payload text), and sends `assignments_bulk` through
// the ONE MatrixActions object — the send's ids are the confirmed
// snapshot. Custom cells (replace or extend) enter NO arm (MAIN-007);
// the outcome is fire-and-forget at the store layer (the family's
// quiet posture, D-314 P2-5) and the refusal records for the grid's
// region alert (D-439). "Preview file…" rides the actions seam (T-359,
// the seam landed T-478) —
// the read window both entry points share.
// THE COLUMN ORDER (T-179, PRJ-019/020, D-366): the "Move left /
// Move right" menu pair routes to `header.move`, and the header cell
// itself is the drag source — native HTML5 drag (no dependency),
// armed exactly when the served id is carried; the ids ride the
// dataTransfer, the drop target sends `header.moveTo` (the sided
// placement the actions compose against the store's full active
// list — the virtualizer's window is never consulted). The feedback
// classes are DOM-transient (column-drag.ts), the menu pair is the
// keyboard alternative. A drag whose press started on one of this
// header's buttons is cancelled at dragstart — the origin is the
// pointerdown fact (the real browser's dragstart target is the
// source element, never the pressed button).
// THE LIVE COLUMN FACTS (T-176, MAIN-028, D-338): the same served seam
// feeds the header's DATA — when the store holds the id, the
// `ProjectColumn` view-model wins for every display fact (name, label,
// color, status, the stamps); without it the `project` prop renders —
// the seed demo world on bare mounts, and the D-324 lookup-miss
// posture (a served prop the store does not hold) otherwise. The tooltip's stamp is the store's Intl display form (the
// mapper's formatDateTime — the boundary rule: only src/date formats);
// a clean served column's sub-line is src/date's short date-time form
// of the raw instant (day-month-time, MAIN-028's example shape), and a
// never-synced one renders the fixed "no
// sync yet" note (no fabricated date). The dirty dot carries the fixed
// unsynced-changes tooltip, and SINCE T-542/D-478 its dirty verdict is
// LIVE in the served world: `liveStatus` overlays the sync store's
// `state://dirty` folds (joined by the served id — one DirtyState cache
// behind the pill, the dialog and the dots) onto the read-derived
// status, ok↔dirty only; the seed world overlays nothing. The "⋮" is
// pinned to the cell's right edge
// by css (UI-023) — the same spot in every column regardless of the
// label width.
// THE D-09 UNAVAILABLE PAIR (T-177, D-360): the Locate…/Archive
// actions render under the unavailable marking (reading 1 — the
// actions belong to the marking; the frozen mock-up has no such
// rendering, the spec wins), live with the served id and inert unfed
// (the T-184 posture). Locate is the add flow's mirror: the pick
// (`dialog_pick_folder` through the store's seam) then the
// `project_relink` send — nothing sent on the cancel null; the gates
// (SEC-003, the `.git` root, DB-015) are the backend's. Archive is
// UI-010's typed-name ask THROUGH the landed ArchiveProjectDialog,
// mounted at this header root (the BulkConfirmDialog posture —
// reading 2: the ask lives at the fragment, the confirmed send rides
// `header.archive`); the ask-time id is the snapshot the send carries
// (confirm-what-you-saw, the pendingBulk discipline). Refusals stay
// quiet here: the store records the envelope for the ONE region alert
// (D-360 reading 4) — the matrix layer never rejects on one.
// THE RUN MARKING (T-552, §16 M3/M5, the D-478 join pattern): the
// header's sub-line gains the column's in-run state while a sync run
// is live — the run covers every active project (OUT-011) and the
// aggregate `sync://progress` ticks carry no project ids, so the
// one honest per-column run fact is the run's liveness (the store's
// flag: the optimistic start's flip and the ticks' fold alike); the
// marking clears at the answer and MAIN-028's own rendering resumes
// (the post-run stamps ride the T-452 read). The hard states keep
// outranking it (the D-478 mirror); the outcome markings are declined
// by MAIN-028's own clean-column letter — the reading is recorded in
// D-488, the outcomes stay the summary window's. The marking carries
// its name for the tree (role="img" + an aria-label naming the
// project — the D-475 lesson 7; the D-09 precedent: per-column names
// never bare). The seed world overlays nothing.
// CONTAINER-AGNOSTIC: props in, one header cell out — no DOM-order
// traversal. SINCE T-169 the header renders the grid's header cell —
// a `div[role="columnheader"]`, the ARIA-grid twin of the old `<th>`
// (MAIN-010/NFR-022) — and takes the OPTIONAL `gridColumn` fact from
// the grid (the column index for aria-colindex, the flex margin for
// the row's flow placement); without it (the bare-mounted showcases
// and specs) it renders the pre-T-169 static markup.
import { computed, inject, useTemplateRef, watch, type CSSProperties } from 'vue'
import { useI18n } from 'vue-i18n'
import MatrixFloatingLayer from './MatrixFloatingLayer.vue'
import BulkConfirmDialog from './BulkConfirmDialog.vue'
import ArchiveProjectDialog from '../projects/ArchiveProjectDialog.vue'
import type {
  ArchiveProjectPayload,
  ArchiveProjectResult,
} from '../projects/ArchiveProjectDialog.vue'
import type { BulkConfirmPayload, BulkConfirmResult } from './BulkConfirmDialog.vue'
import {
  BULK_CONFIRM_THRESHOLD,
  bulkAffectedIds,
  visibleColumnInstructions,
  type ColumnBulkAction,
} from './column-bulk'
import {
  beginColumnDrag,
  endColumnDrag,
  hoverColumnDrop,
  leaveColumnHover,
  noteColumnPress,
  takeColumnDrop,
} from './column-drag'
import { FloatingLayerKey, useFloatingLayer, type ColumnMenuAction } from './floating'
import { injectMatrixActions } from '../../stores/matrix/actions'
import { matrixUiKey } from '../../stores/matrix/ui'
import { useLibraryStore } from '../../stores/library/store'
import { useProjectsStore } from '../../stores/projects/store'
import { useSyncStore } from '../../stores/sync/store'
import { useDialog } from '../ui/useDialog'
import { formatDayMonthTime } from '../../date'
import { isProjectColor } from '../../lib/project-colors'
import type { MatrixProject, ProjectColumn, ProjectStatus } from '../../stores/projects/types'
import { fireAndForget } from '../../lib/fire-and-forget'

const props = defineProps<{
  /** The column's project (the header shows its label, color, status) —
   *  the served `ProjectColumn` in the live app, the seed demo's
   *  `Project` on bare mounts (the MatrixProject union). */
  readonly project: MatrixProject
  /**
   * The column's grid fact (T-169): the column's index in the VISIBLE
   * list — absolute (over the whole served set) only while no project
   * is filtered away, which is the resting world (since T-180/D-316
   * the filter shortens the list; the ARIA numbering stays truthful:
   * aria-colindex is the visible-list position and aria-colcount the
   * visible count). 0-based, the grid adds the two pinned columns.
   * `inset` — the cell's flex margin-inline-start, non-zero for the
   * window's first column only (the corner pair consumes the pinned
   * strip, so the first header pushes itself to its column's content
   * x; the following headers sit adjacent in flow). The headers are
   * FLOW items, not absolute cells: the row's height must come from
   * their two-line content (the reference's `th` sized the row;
   * absolute cells contribute no height — the round-1 review's P2-3).
   * Absent on bare mounts — the header then renders unpositioned,
   * exactly the pre-T-169 markup.
   */
  readonly gridColumn?: { readonly index: number; readonly inset: number }
  /**
   * The column's served project id (T-184, D-324 reading 4 — the
   * T-171 optional-facts posture, the cell's exact precedent): the
   * identity the column's live flows address the wire by — the two
   * bulk actions, the preview, the column-order pair, the D-09 pair
   * and the settings pencil (T-511). The grid feeds it from the
   * served columns since T-511; absent on bare mounts (the DEV
   * showcases and the specs — the seed demo's `Project` carries no
   * id), so every flow stays inert there; with it BOTH providers are
   * required — the matrix actions provider and the matrix ui owner
   * (a wiring bug is loud at mount, never half-inert).
   */
  readonly projectId?: string
}>()

const { t, n } = useI18n()

// --- The column bulk flow (T-184, D-324 readings 4–7): live exactly
// --- when the served id is carried; the wiring loudness mirrors the
// --- cell's (a carried id without a provider is a mount-time error).
const providedUi = inject(matrixUiKey)
if (props.projectId !== undefined && providedUi === undefined) {
  throw new Error(
    'ProjectColumnHeader: a served projectId without the matrix UI provider — a wiring bug',
  )
}
const actions = props.projectId === undefined ? undefined : injectMatrixActions()

// --- The file-preview window seam (T-359, MAIN-033; the actions seam
// --- lands T-478): both entry points (the icon, the menu's first
// --- item) call the ONE actions arm — the provider's registry owns
// --- the 'projects.preview' window over the served id.

/**
 * The preview arm: the window is the registry's (App.vue renders the
 * stack); the id is the payload's whole fact — the window reads its
 * own preview (the self-contained posture). The call rides the
 * actions seam (T-478): the provider's arm holds the registry owner,
 * the header never touches it directly.
 */
const startPreview = (): void => {
  const projectId = props.projectId
  if (projectId === undefined || actions === undefined) return
  actions.header.previewFile(projectId)
}

/**
 * The settings pencil (PRJ-008, T-511): the shell's settings opener
 * through the actions seam — the read-and-open behavior is the
 * openSettings arm's (the served row read, the mapped facts, the
 * stale arms shut). Unfed (a bare mount), the click writes nothing
 * (the T-184 posture).
 */
const startEdit = (): void => {
  const projectId = props.projectId
  if (projectId === undefined || actions === undefined) return
  actions.header.openSettings(projectId)
}

// --- The live column facts (T-176, D-338 reading 1): the served seam
// --- adopts the projects store's ProjectColumn by id.
// Conditional on the served id exactly like the actions lookup above:
// bare mounts — the DEV showcases and the floating specs — run without
// an active Pinia, and an unfed header reads the seed prop only.
const projectsStore = props.projectId === undefined ? undefined : useProjectsStore()
// The dirty set's owner (T-542/D-478): the same conditional adoption —
// the dot joins THIS store's live set by the served id (one DirtyState
// cache behind the pill, the dialog and the dots; the D-478 reading ii
// declined a second, projects-side fold).
const syncStore = props.projectId === undefined ? undefined : useSyncStore()

/**
 * One header's display facts: what the template renders, whichever
 * world feeds it. `stamp` is the tooltip's last-sync display form
 * (the seed's pre-rendered string, or the store's Intl form) — null
 * only in the served before-first-sync world (OUT-020: no fabricated
 * date). (Round-1 P3-2: the raw `lastSyncedAt` is NOT carried here —
 * only the clean sub-line consumes it, and that arm must know the
 * WORLD (seed shortening vs Intl form), which only `servedColumn`
 * answers; a null means different things in the two worlds.)
 */
type HeaderView = {
  readonly name: string
  readonly label: string
  readonly color: string
  readonly status: ProjectStatus
  readonly stamp: string | null
}

/**
 * The column's live view-model, resolved by the served id (D-338
 * reading 1): the projects store's row for the carried id, undefined
 * when the seam is unfed (no id — the demo world) or the store does
 * not hold the id (the D-324 stale-id posture). Conditional store
 * adoption — bare mounts run without an active Pinia.
 */
const servedColumn = computed<ProjectColumn | undefined>(() =>
  projectsStore === undefined || props.projectId === undefined
    ? undefined
    : projectsStore.byId.get(props.projectId),
)

/**
 * The display facts (D-338 reading 1): the served column's when the
 * store holds the id — the store is the truth the availability and
 * file-changed events fold into (T-153's subscriptions; T-178's seam) —
 * the seed prop's otherwise.
 */
const view = computed<HeaderView>(() => {
  const col = servedColumn.value
  if (col === undefined) {
    return {
      name: props.project.name,
      label: props.project.label,
      color: props.project.color,
      status: props.project.status,
      stamp: props.project.syncedAt,
    }
  }
  return {
    name: col.name,
    label: col.label,
    color: col.color,
    status: col.status,
    stamp: col.syncedAt,
  }
})

/**
 * The status the header renders (T-542/D-478): `view`'s status with
 * the dirty axis overlaid by the sync store's LIVE verdict — the dot
 * follows the `state://dirty` folds between reads, the way the pill
 * already does. The verdict itself: `dirtyIds.has(id)` while the
 * store's newest settled load is trustworthy — the pill's own count
 * boundary (`loaded && !loadFailed && !joinFailed`, SyncPanel's
 * showCounter: a failed read of EITHER family returns before the set
 * is re-derived, leaving it empty on a cold start and stale on a warm
 * one — the round-1 P2); otherwise (before the first load, or under a
 * failed read) the read-derived flag UNIONed with the set. The union's
 * two arms answer the two failed-era facts: the flags arm carries the
 * freshest READ's verdict (a set that never derived must not hide it —
 * the round-1 P2), the set arm carries the FOLDS, which keep landing
 * while the reads fail (the subscription is app-lifetime — a live
 * dirty verdict must light the dot in a stood-down era; the header
 * battery's live-fold pin reddens under a flag-alone fallback). Where
 * a folded verdict and a NEWER read contradict (a lost event's
 * residue — the at-least-once transport), the dot keeps the folded
 * claim: the read-settles-it letter (bindings.ts's `dirty` doc,
 * dirty_recalc.rs's record) is the pill's abstention rule, and the
 * dot — unable to abstain — picks the least-wrong claim (over-report,
 * self-healing at the next good read, the dialog's own untrusted-world
 * posture). The overlay moves ONLY the dirty axis of MAIN-028's
 * precedence: `ok` and `dirty` flip live, while unavailable/deleted/
 * external keep outranking a live dirty verdict (D-348 reading 3's
 * independence — a dirty event never promotes a column the read shows
 * external). The seed world (no served column — bare mounts and the
 * D-324 lookup-miss posture) overlays nothing: the seed prop's status
 * stands.
 */
const liveStatus = computed<ProjectStatus>(() => {
  const status = view.value.status
  const id = props.projectId
  const col = servedColumn.value
  if (id === undefined || col === undefined || syncStore === undefined) return status
  const dirty =
    syncStore.loaded && !syncStore.loadFailed && !syncStore.joinFailed
      ? syncStore.dirtyIds.has(id)
      : col.dirty || syncStore.dirtyIds.has(id)
  if (status === 'ok') return dirty ? 'dirty' : 'ok'
  if (status === 'dirty') return dirty ? 'dirty' : 'ok'
  return status
})

/**
 * The color chip's binding (round-1 P1-1): the two worlds speak
 * different vocabularies in the same field — the seed's `Project.color`
 * is 6-digit hex, the served `ProjectColumn.color` is the DB-040 palette
 * MEMBER string (the wire's stored spelling). A raw member name is not
 * a CSS color (`amber`/`slate` invalidate the declaration at
 * computed-value time and the `var()` fallback does not fire; the other
 * ten collide with legacy named colors), so a member crosses the
 * `isProjectColor` boundary into its theme token `--proj-<member>` —
 * the row dot's exact idiom (MatrixInstructionRow, D-307 reading 5);
 * anything else (the seed hex) binds as-is. CONTRACT NOTE (round-2
 * P3-3): the else arm does not reproduce the row idiom's `undefined`
 * fallback — the seed world REQUIRES the raw binding, and an
 * out-of-contract served value (DB-040 makes the wire a member) would
 * invalidate the declaration; the assumption is the wire contract
 * itself, recorded here rather than guarded with a color-shape
 * heuristic.
 */
const colorStyle = computed<CSSProperties>(() =>
  isProjectColor(view.value.color)
    ? { '--c': `var(--proj-${view.value.color})` }
    : { '--c': view.value.color },
)

/**
 * The flow's confirmation dialog (the T-149 owner rule — the header
 * is the component the flow starts from): the component instance
 * mounts `v-if` at this header while open, and its DOM anchor is
 * document.body via the dialog's own Teleport (T-549/D-485).
 */
const confirmDialog = useDialog<BulkConfirmPayload, BulkConfirmResult>()

/**
 * The arm the open confirmation stands over. The ids SNAPSHOT the set
 * the count stated (confirm-what-you-saw: the continue send carries
 * exactly them, even if the store folds in between). A plain variable
 * on purpose — the payload carries the count text and nothing here
 * needs reactivity, so the header source stays free of ref-style
 * calls (the floating-owner.spec structural needle).
 */
let pendingBulk: { readonly action: ColumnBulkAction; readonly ids: readonly string[] } | null =
  null

/**
 * The send, through the ONE actions object (the R4 ruling). The
 * outcome is deliberately unconsumed at this layer (fire-and-forget):
 * a wire refusal leaves the store untouched and the UI unchanged —
 * the matrix family's quiet store posture (D-314 P2-5); SINCE
 * T-434/D-439 the refusal records into the store's `writeError` and
 * the grid's region alert renders it.
 */
const runBulk = (action: ColumnBulkAction, ids: readonly string[]): Promise<void> => {
  const projectId = props.projectId
  if (projectId === undefined || actions === undefined) return Promise.resolve()
  return action === 'assign'
    ? actions.header.assignAllVisible(projectId, ids)
    : actions.header.clearColumn(projectId, ids)
}

/**
 * The menu item's arm: derive the visible, affected set at fire time
 * (the store's served tree + the ui owner's members, READ-ONLY —
 * D-324 readings 1–2), then send (1–9), ask (10+), or do nothing
 * (0 affected — the column is already in the asked state).
 */
const startColumnBulk = (action: ColumnBulkAction): void => {
  const projectId = props.projectId
  // The seam unfed — the demo world: the menu closed, nothing writes
  // (the skeleton's posture extended to the two items).
  if (projectId === undefined || providedUi === undefined || actions === undefined) return
  const store = useLibraryStore()
  const visible = visibleColumnInstructions(store.rows, {
    searchQuery: providedUi.searchQuery.value,
    showHidden: providedUi.showHidden.value,
    collapsedSectionIds: providedUi.collapsedSectionIds.value,
  })
  const affected = bulkAffectedIds(
    visible.map((row) => ({ instructionId: row.id, cell: store.cellFor(row.id, projectId) })),
    action,
  )
  if (affected.length === 0) return
  if (affected.length >= BULK_CONFIRM_THRESHOLD) {
    pendingBulk = { action, ids: affected }
    confirmDialog.show({
      text:
        action === 'assign'
          ? t('matrix.columnBulk.confirmAssign', { count: n(affected.length) }, affected.length)
          : t('matrix.columnBulk.confirmClear', { count: n(affected.length) }, affected.length),
    })
    return
  }
  fireAndForget(runBulk(action, affected))
}

// The confirmation's answer (the T-149 contract: the owner inspects
// the typed result after the close). 'continue' sends the snapshot;
// 'cancel'/'close' drop it and clear the arm.
watch(
  () => confirmDialog.open,
  (open) => {
    if (open) return
    const pending = pendingBulk
    pendingBulk = null
    if (pending === null || confirmDialog.result !== 'continue') return
    fireAndForget(runBulk(pending.action, pending.ids))
  },
)

// --- The D-09 unavailable pair (T-177, D-360): live exactly when the
// --- served id is carried; unfed, the clicks write nothing (the
// --- T-184 posture).

/**
 * The Locate flow's re-entry latch (reading 3): a plain variable —
 * the floating-owner structural needle's recorded plain-mutable
 * class; both commands are idempotent by contract (D-208 point 3, the
 * archived re-send), so the latch guards the pick window's double
 * start, not correctness. The ask's send window needs no latch: the
 * close watch fires once.
 */
let locateInFlight = false

/** The Locate arm: pick, then send — the cancel null sends nothing. */
const startLocate = (): void => {
  const projectId = props.projectId
  if (projectId === undefined || actions === undefined) return
  if (locateInFlight) return
  locateInFlight = true
  // The flow never rejects by contract (the store answers WriteOutcome
  // and records the envelope); the fire-and-forget seam carries a
  // contract-bug rejection anyway (D-435/D-464).
  fireAndForget(
    actions.header.locate(projectId).finally(() => {
      locateInFlight = false
    }),
  )
}

/**
 * The archive ask (reading 2): the flow's OWN dialog state, mounted
 * `v-if` at this header's root while open (the BulkConfirmDialog
 * posture — BaseModal is a native top-layer dialog). The ask builds
 * from the SERVED column's name (identity by id); a missing column is
 * the inert arm — the ask does not open. SINCE T-463 the payload also
 * carries the served id: `projects_list` then carried no `added_via`
 * (reading 5's wire fact — and the seed prop's origin stays demo
 * data, the D-338 reading-8 principle), so the ask could not state
 * the PRJ-017 clause upfront; the dialog reads its own origin through
 * `project_get` (D-293's per-entity read) and the settled `scan`
 * answer appends the clause (the D-360 reading-5 recorded follow-up,
 * closed here). `projects_list` has served the flattened `ProjectDto`
 * (`added_via` included) since T-632/D-627, yet the live ask still
 * passes `projectName` and `projectId` alone, so the clause is still
 * not stated upfront — the dialog's own read stays the origin source.
 */
const archiveAsk = useDialog<ArchiveProjectPayload, ArchiveProjectResult>()

/**
 * The arm the open ask stands over — the ask-time id snapshot
 * (confirm-what-you-saw): the confirmed send carries exactly it, even
 * if the prop rebinds while the window is open. A plain variable on
 * purpose (the pendingBulk discipline). The same snapshot rides the
 * payload for the dialog's origin read.
 */
let pendingArchiveId: string | null = null

const startArchive = (): void => {
  const projectId = props.projectId
  if (projectId === undefined || actions === undefined) return
  const column = servedColumn.value
  if (column === undefined) return
  pendingArchiveId = projectId
  archiveAsk.show({ projectName: column.name, projectId })
}

// The ask's answer: 'archive' sends the snapshot; 'cancel'/'close'
// drop it and clear the arm (the T-182 hide-ask shape).
watch(
  () => archiveAsk.open,
  (open) => {
    if (open) return
    const id = pendingArchiveId
    pendingArchiveId = null
    if (id === null || archiveAsk.result !== 'archive' || actions === undefined) return
    fireAndForget(actions.header.archive(id))
  },
)

/**
 * The clean column's short last-sync sub-line (MAIN-028). SERVED WORLD
 * (D-338 reading 5; the reading-3 follow-up landed by T-404): the Intl
 * short date-time form of the RAW instant through src/date
 * (`formatDayMonthTime` — day, month and the clock time, MAIN-028's
 * "19 Nov, 09:14" example shape; the year and the zone stay out — the
 * tooltip carries the full UI-020 stamp), and before the first sync the
 * fixed "no sync yet" note — no fabricated date. SEED WORLD: the
 * mock-up's shortening of the demo's long display stamp ("19 Nov, 09:14"
 * — the demo format fact, pinned by the battery).
 */
const cleanSubLine = computed<string>(() => {
  const col = servedColumn.value
  if (col !== undefined) {
    return col.lastSyncedAt === null
      ? t('matrix.header.subNeverSynced')
      : formatDayMonthTime(col.lastSyncedAt)
  }
  const stamp = props.project.syncedAt
  // A null stamp in the fallback arm is the stale served column's
  // world (the store lookup missed — the D-324 posture): the same
  // honest never-synced note the served arm renders, no fabricated
  // date. The seed demo's stamp is always the display string.
  if (stamp === null) return t('matrix.header.subNeverSynced')
  const match = /^(\d{1,2} [A-Za-z]{3}) \d{4}, (\d{2}:\d{2})/.exec(stamp)
  return match === null ? stamp : `${match[1]}, ${match[2]}`
})

/**
 * The header tooltip: the full name, the status sentence, the stamp
 * (D-338 reading 2 — the served stamp is the store's Intl display
 * form, never a header-side re-format). Before the first sync there is
 * no stamp: for the ok/dirty sentences (whose only content beyond the
 * name IS the stamp) the never-synced sentence renders; for the three
 * state sentences (external/unavailable/deleted — actionable facts the
 * tooltip must not drop, round-1 P3-1: the fixture gives every
 * unavailable row a null stamp, and a real fresh project can go
 * unavailable before its first sync) the status sentence stays and the
 * catalog's never word rides as the stamp (round-2 P3-2: "Last
 * successful sync: never" — the sub-line's "no sync yet" note read as
 * a contradiction in that slot) — no fabricated date, nothing
 * lost. The deleted arm's served sentence is the file-less one — the
 * column view-model carries no file name (the wire serves none), and
 * the seed prop's baseFile would be demo data next to a live project.
 */
const headerTitle = computed(() => {
  const name = view.value.name
  const stamp = view.value.stamp
  if (stamp === null) {
    const note = t('matrix.header.stampNever')
    switch (liveStatus.value) {
      case 'ok':
      case 'dirty':
        return t('matrix.header.titleNeverSynced', { project: name })
      case 'external':
        return t('matrix.header.titleExternal', { project: name, stamp: note })
      case 'unavailable':
        return t('matrix.header.titleUnavailable', { project: name, stamp: note })
      case 'deleted':
        return t('matrix.header.titleDeletedNoFile', { project: name, stamp: note })
      default: {
        const exhaustive: never = liveStatus.value
        throw new Error(`unknown project status: ${String(exhaustive)}`)
      }
    }
  }
  switch (liveStatus.value) {
    case 'ok':
    case 'dirty':
      return t('matrix.header.titleOk', { project: name, stamp })
    case 'external':
      return t('matrix.header.titleExternal', { project: name, stamp })
    case 'unavailable':
      return t('matrix.header.titleUnavailable', { project: name, stamp })
    case 'deleted':
      // The file-named sentence is the SEED world's (the demo's
      // baseFile fact — the union narrows it: only the seed `Project`
      // carries the field). A served column renders the file-less
      // sentence in both its arms: the view-model `ProjectColumn`
      // carries no file name (the mapper folds only MAIN-028's column
      // facts), and the seed prop's `baseFile` is demo data that must
      // not leak into a live project's tooltip (D-338 reading 8) —
      // not a missing wire field: `projects_list` has served the base
      // name since T-632/D-627 (the flattened `ProjectDto`'s
      // `base_name: BaseName`, D-627). A store-missed stale column
      // fabricates none either.
      return servedColumn.value === undefined && 'baseFile' in props.project
        ? t('matrix.header.titleDeleted', {
            project: name,
            file: props.project.baseFile,
            stamp,
          })
        : t('matrix.header.titleDeletedNoFile', { project: name, stamp })
    default: {
      const exhaustive: never = liveStatus.value
      throw new Error(`unknown project status: ${String(exhaustive)}`)
    }
  }
})

/** The sub-line: a clean column shows the short last-sync stamp. */
const isOk = computed(() => liveStatus.value === 'ok')

/** The sub-line text per status (MAIN-028: icon + visible short text). */
const statusText = computed(() => {
  switch (liveStatus.value) {
    case 'dirty':
      return t('matrix.header.subDirty')
    case 'external':
      return t('matrix.header.subExternal')
    case 'unavailable':
      return t('matrix.header.subUnavailable')
    case 'deleted':
      return t('matrix.header.subDeleted')
    case 'ok':
      return cleanSubLine.value
    default: {
      const exhaustive: never = liveStatus.value
      throw new Error(`unknown project status: ${String(exhaustive)}`)
    }
  }
})

// --- The run marking (T-552, the D-478 join pattern; the readings in
// --- DECISIONS.md D-488): the sync run's per-column fact. The run is
// --- column-agnostic on the wire (the aggregate `sync://progress`
// --- ticks carry no project ids), so the one honest per-column run
// --- fact is the run's own liveness — the store's flag.

/**
 * The in-run marking this header's sub-line shows, or null for
 * MAIN-028's own rendering. The readings' recorded rule (D-488): the
 * run covers EVERY active column (OUT-011 — "Run sync … covers all
 * active projects"), the wire's aggregate ticks cannot name projects,
 * so no per-project mid-run claim is fabricated — one marking per
 * column while the store holds the flag (the optimistic start's flip
 * and the `sync://progress` ticks' fold alike). The three hard states
 * keep outranking a run fact (D-348 reading 3's independence — the
 * D-478 mirror): an external/unavailable/deleted column keeps its
 * MAIN-028 marking through the run, the panel's "k of N" carries the
 * liveness. At the answer the marking clears and MAIN-028's own
 * rendering resumes — the stamps the post-run read installs (OUT-020,
 * T-452) and the dot that survives a stopped run. The seed world
 * (bare mounts, the D-324 lookup-miss posture) overlays nothing.
 * THE OUTCOME MARKINGS ARE DECLINED BY THE SPEC'S OWN LETTER
 * (MAIN-028): a clean column shows the short time of its last sync as
 * visible text — a per-project outcome marking standing after the run
 * would replace exactly that stamp on exactly the columns the run
 * cleaned, and the third header line is the grid layout this card is
 * out of scope to rework; the per-project outcomes render in the
 * summary window (MAIN-024's letter, landed T-203/D-357), fed by the
 * same answer this marking's clearing reads.
 */
type RunMark = { readonly kind: 'running' }

const runMark = computed<RunMark | null>(() => {
  const id = props.projectId
  // The seed world's both arms overlay nothing (the D-324 posture): an
  // unfed header AND a served id the projects store does not hold —
  // the sub-line renders the prop's world, a live run fact would mix
  // two worlds in one line (the D-338 reading-1 posture).
  if (id === undefined || servedColumn.value === undefined || syncStore === undefined) {
    return null
  }
  const status = liveStatus.value
  if (status === 'external' || status === 'unavailable' || status === 'deleted') return null
  if (syncStore.isRunning) return { kind: 'running' }
  return null
})

/** The marking's visible short text (MAIN-028's anatomy). */
const runText = computed(() => (runMark.value === null ? '' : t('sync.runState.running')))

/**
 * The marking's accessible name (the D-475 lesson 7 — the bridge
 * names no plain text, and per-column names are never bare, the D-09
 * precedent): the project and the state, one sentence; the `title`
 * carries the same sentence (hover parity).
 */
const runAria = computed(() =>
  runMark.value === null ? '' : t('sync.runState.runningAria', { project: view.value.name }),
)

// --- The menu rides the ONE floating-layer owner (T-368): the
// --- header holds no layer state — the "⋮" toggles through the owner.
// Bare mounts (no provider — the showcases, the specs) fall back to
// the same module singleton and render their own host instance;
// provided headers render nothing here (the frame's host does).
const provided = inject(FloatingLayerKey)
const layer = provided ?? useFloatingLayer()
const bareHost = provided === undefined

/** The "⋮" element — the trigger the owner's state names when open. */
const menuBtn = useTemplateRef<Element>('menuBtn')

/** True while THIS header's "⋮" is the open layer's trigger. */
const menuOpen = computed(
  () =>
    layer.state.value !== null &&
    layer.state.value.kind === 'menu' &&
    layer.state.value.trigger === menuBtn.value,
)

/**
 * This card routes ONLY its items: the preview id (T-359 — the read
 * window both entry points share), the two bulk ids (T-184), the
 * column-order pair (T-179 — the menu is the drag's keyboard
 * alternative, PRJ-019/020's own sentence).
 */
const onColumnAction = (action: ColumnMenuAction): void => {
  if (action === 'preview') startPreview()
  if (action === 'assign' || action === 'clear') startColumnBulk(action)
  if (action === 'moveLeft' || action === 'moveRight') {
    const projectId = props.projectId
    if (projectId === undefined || actions === undefined) return
    actions.header.move(projectId, action === 'moveLeft' ? 'left' : 'right')
  }
}

// --- The drag arm (T-179, D-366 readings 4–6): native HTML5 drag on
// --- the header cell, live exactly when the served id is carried —
// an unfed header is not a source and refuses hover-drops (the demo
// grid stays inert, the T-184 posture). The mechanics (the payload
// type, the guards, the DOM-transient classes) live in column-drag.ts
// — no owned reactive state here (the structural needle), and no
// index math: the drop passes ids, the actions compose against the
// store's full active list, so the virtualizer's window is never
// consulted (a scroll mid-drag cannot corrupt the move).

const onDragStart = (event: DragEvent): void => {
  const projectId = props.projectId
  if (projectId === undefined || actions === undefined) return
  beginColumnDrag(event, projectId)
}

// The press origin's stash (the round-1 P1 fix): the real browser's
// dragstart target is the SOURCE element — never the pressed button —
// so the button origin is only observable here, at pointerdown time
// (column-drag.ts noteColumnPress; the unguarded note has no behavior
// unfed — an unfed header cannot reach a dragstart).
const onPointerDown = (event: PointerEvent): void => {
  noteColumnPress(event)
}

const onDragOver = (event: DragEvent): void => {
  const projectId = props.projectId
  if (projectId === undefined || actions === undefined) return
  hoverColumnDrop(event, projectId)
}

const onDrop = (event: DragEvent): void => {
  const projectId = props.projectId
  if (projectId === undefined || actions === undefined) return
  const dropped = takeColumnDrop(event)
  if (dropped === null || dropped.id === projectId) return
  actions.header.moveTo(dropped.id, projectId, dropped.side)
}

const onDragEnd = (event: DragEvent): void => {
  if (props.projectId === undefined) return
  endColumnDrag(event)
}

const onDragLeave = (event: DragEvent): void => {
  if (props.projectId === undefined) return
  leaveColumnHover(event)
}

const toggleMenu = (): void => {
  if (menuOpen.value) {
    layer.close()
    return
  }
  if (menuBtn.value === null) return
  // The bulk items' behavior is live (T-184): the onSelect seam the
  // floating owner's payload carries — the menu itself stays the
  // owner's (the H2 ruling, D-294).
  layer.open({ kind: 'menu', onSelect: onColumnAction }, menuBtn.value)
}

// The status type guard for the template's icon branches (a ProjectStatus
// narrow, since only two statuses draw an icon).
const hasWarningIcon = (status: ProjectStatus): boolean =>
  status === 'external' || status === 'deleted'

/**
 * The header cell's grid placement (T-169): a flow item in the header
 * row's flex line, pushed to its column's content x by the flex
 * margin (the window's first column carries the whole pinned-strip
 * offset; the rest sit adjacent at one column width apart). Flow, not
 * absolute — the row's height must come from this cell's two-line
 * content. Undefined on bare mounts (no grid fact): the header keeps
 * the pre-T-169 static flow.
 */
const gridStyle = computed<CSSProperties | undefined>(() => {
  const col = props.gridColumn
  if (col === undefined) return undefined
  return { marginInlineStart: `${col.inset}px` }
})
</script>

<template>
  <!-- The grid's header cell (T-169): the ARIA-grid twin of the old
       <th> — role=columnheader, aria-colindex only under the grid,
       margin-placed in the header row's flex line by the inline
       style there. The drag bindings (T-179, D-366 reading 4) arm
       exactly when the served id is carried — unfed, the attribute
       reads false and the hover guards refuse (the demo grid stays
       inert); the keyboard alternative is the "⋮" menu's Move pair
       (PRJ-019/020's own sentence). -->
  <div
    role="columnheader"
    class="c-proj"
    :draggable="projectId !== undefined"
    :aria-colindex="gridColumn === undefined ? undefined : gridColumn.index + 3"
    :style="gridStyle"
    :title="headerTitle"
    @dragstart="onDragStart"
    @dragend="onDragEnd"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
    @pointerdown="onPointerDown"
  >
    <span class="proj-line">
      <span class="proj-color" :style="colorStyle" aria-hidden="true"></span>
      <span class="proj-label">{{ view.label }}</span>
      <span class="proj-name visually-hidden">{{ view.name }}</span>
      <!-- Edit project (PRJ-008): the pencil is LIVE since T-511 —
           the actions seam's openSettings arm reads the served row
           and opens the settings window on the mapped facts. Unfed
           (a bare mount), the click writes nothing (the T-184
           posture). -->
      <button
        type="button"
        class="cell-icon cell-icon--edit proj-edit"
        :title="t('matrix.header.editProject', { project: view.name })"
        :aria-label="t('matrix.header.editProject', { project: view.name })"
        @click="startEdit()"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.03a.996.996 0 0 0 0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"
          />
        </svg>
      </button>
      <!-- File preview (MAIN-033, T-359): opens the app-level
           'projects.preview' window over the served id — the same
           window the "⋮" menu's first item opens (D-203: both entry
           points stand). Unfed, the click writes nothing (the
           T-184 posture). -->
      <button
        type="button"
        class="cell-icon proj-preview"
        :title="t('matrix.header.previewFile', { project: view.name })"
        :aria-label="t('matrix.header.previewFile', { project: view.name })"
        @click="startPreview()"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M14 2H6c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z"
          />
        </svg>
      </button>
      <!-- Column actions menu, at the cell's right edge (UI-023): the
           auto margin pins it there in every column, regardless of the
           label width (matrix-popover.css — the effective rule's home
           since the round-1 P2-1 withdrawal of the duplicate). -->
      <button
        ref="menuBtn"
        type="button"
        class="cell-icon col-menu-btn"
        :aria-haspopup="true"
        :aria-expanded="menuOpen"
        :title="t('matrix.header.columnActions', { project: view.name })"
        :aria-label="t('matrix.header.columnActions', { project: view.name })"
        @click="toggleMenu()"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"
          />
        </svg>
      </button>
    </span>
    <!-- The run marking (T-552): the column's in-run state in
         MAIN-028's icon + visible-short-text anatomy, live exactly
         while the store holds the run flag. role="img" + the
         aria-label carry the name for the tree (the D-475 lesson: the
         bridge names no plain text); the spinner is decoration inside
         the named span and reuses the panel's .sync-spinner visual
         (shipped globally via main.css) — its reduce-motion rule
         (UI-022) rides along. -->
    <span
      v-if="runMark !== null"
      class="proj-sub st-run"
      role="img"
      :title="runAria"
      :aria-label="runAria"
    >
      <span class="sync-spinner" aria-hidden="true"></span>
      {{ runText }}
    </span>
    <span v-else-if="isOk" class="proj-sub">{{ statusText }}</span>
    <!-- Dirty: the dot with its fixed unsynced-changes tooltip (DB-021,
         D-338 reading 4), then the text (the mock-up's st-dirty line).
         SINCE T-542/D-478 the marking follows the sync store's live
         dirty folds between reads (the served world's liveStatus); the
         seed world keeps the read-derived status. -->
    <span v-else-if="liveStatus === 'dirty'" class="proj-sub st-dirty">
      <span class="dot" aria-hidden="true" :title="t('matrix.header.dirtyHint')"></span>
      {{ statusText }}
    </span>
    <!-- External / deleted: the warning triangle (the mock-up's
         st-warn line). -->
    <span v-else-if="hasWarningIcon(liveStatus)" class="proj-sub st-warn">
      <svg class="ic" viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="M8 2.6 14.4 13.4H1.6Z"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linejoin="round"
        />
        <path d="M8 6.8v3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
        <circle cx="8" cy="11.6" r=".9" fill="currentColor" />
      </svg>
      {{ statusText }}
    </span>
    <!-- Unavailable: the circle-slash (the mock-up's st-off line). -->
    <span v-else class="proj-sub st-off">
      <svg class="ic" viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="5.4" fill="none" stroke="currentColor" stroke-width="1.5" />
        <path
          d="M4.6 11.4l6.8-6.8"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
        />
      </svg>
      {{ statusText }}
    </span>
    <!-- The D-09 unavailable pair (T-177): Locate… and Archive under
         the marking (D-360 reading 1). Live with the served id; in the
         demo world the clicks write nothing (the T-184 posture). The
         visible texts are D-09's own words; the accessible names carry
         the project (multiple columns must not share a bare
         "Locate…"). -->
    <span v-if="liveStatus === 'unavailable'" class="proj-actions">
      <button
        type="button"
        class="proj-action-btn"
        :title="t('matrix.header.locateAria', { project: view.name })"
        :aria-label="t('matrix.header.locateAria', { project: view.name })"
        @click="startLocate()"
      >
        {{ t('matrix.header.locateAction') }}
      </button>
      <button
        type="button"
        class="proj-action-btn"
        :title="t('matrix.header.archiveAria', { project: view.name })"
        :aria-label="t('matrix.header.archiveAria', { project: view.name })"
        @click="startArchive()"
      >
        {{ t('matrix.header.archiveAction') }}
      </button>
    </span>
    <!-- Bare-mount fallback (D-294 reading 3, the script comment): a
         provided header renders nothing here — the grid's host does. -->
    <MatrixFloatingLayer v-if="bareHost && menuOpen" />
    <!-- The column bulk's confirmation (T-184, UI-010): the flow's
         own dialog state, mounted while open (the T-149 owner rule).
         The dialog anchors at the document root (its own Teleport,
         T-549/D-485): a top-layer dialog is position-safe at any
         anchor, but WebKitGTK's aria-modal pruning dropped the
         fragment-anchored dialogs in the live walk (app-level anchors
         exposed; nested anchors untested). -->
    <BulkConfirmDialog v-if="confirmDialog.open" :dialog="confirmDialog" />
    <!-- The archive ask (T-177, UI-010, reading 2): the landed
         ArchiveProjectDialog through this header's own dialog state —
         the confirmed 'archive' result sends header.archive with the
         ask-time id snapshot (the watch above). Root anchor: see the
         T-549 note above. -->
    <ArchiveProjectDialog v-if="archiveAsk.open" :dialog="archiveAsk" />
  </div>
</template>
