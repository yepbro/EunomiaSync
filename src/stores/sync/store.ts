// The sync store (T-155): the run state, the progress, the last run's
// summary and the dirty list — the §7.10 Sync module's reads
// (`sync_status`, `sync_last_result`), the `sync_run` call, and the
// `sync://progress` + `state://dirty` subscriptions (§7.10, SYS-003,
// DB-022, MAIN-024…031), plus the `sync://close-confirmation` ask
// (§9.4's closing paragraph; T-205/D-369) and its two answers
// (`sync_confirm_exit` / nothing).
//
// The boundary rules (the 2026-11-26 architecture review, per the
// T-153/T-154 precedents):
// - The store serves ONLY view-models (src/stores/sync/types.ts); the
//   wire → view-model mapping lives in ./mappers (pure, table-tested)
//   and nothing raw crosses out of here.
// - Identity is the row id everywhere — the dirty fold, the summary
//   rows, the run outcome's confirmation ids — never a display name.
// - Stamps leave in the forms the mappers build: the panel's last-
//   success stamp rides raw AND display (src/date formats inside the
//   mapper); the summary's stamps stay raw (nothing renders them yet).
//
// ONE store for run state, summary and dirty, on purpose: the sync
// panel (MAIN-024…031) renders all three facts in one region — the
// pill, the live region and the "Unsynced changes" dialog — and
// `sync_status`'s dirty count aggregates the very verdicts the
// `state://dirty` event diffs (the wire docs pin their agreement:
// pill, column dots and event are one DirtyState cache). A separate
// dirty store would split the pill's number from the rows' set across
// two owners of the same cache.
//
// The events seams: `src/ipc` serves commands only — one `ipc.events`
// serving both backends is the facade task's recorded line (the
// D-112 follow-up; T-417's card). This domain has THREE event
// sources, so the store takes THREE seams as parameters (the T-153
// idiom, one per source): `SyncProgressEvents` (sync://progress — the
// mock's `syncRun` streams the mirror since D-407; the Rust pipeline's
// own emitter is production's), `DirtyEvents` (state://dirty — the mock
// accessor exists since T-423 and its source emits: the dirty-recalc
// twin `runMockDirtyRecalc` in the mock's `./state`, the D-121
// lineage — the commit seam arms it on every committed mock mutation
// and `syncRun` publishes the after-sync cleanings), and
// `CloseConfirmationEvents` (sync://close-confirmation — the mock
// bus's accessor exists, no runtime source: the emitting backend is
// the close interception, D-219; T-205/D-369). The facade's
// `ipc.events` serves both backends since T-417; the app passes all
// three seams from it (the shell's wiring — progress and
// close-confirmation with T-455, the dirty seam with T-533/D-470's
// delta ruling) and the tests pass the mock
// bus's accessors (the dirty one now end to end, the
// source-less close-confirmation one hand-rolled). The store itself
// imports no bindings and no mock module (the mock layer must stay
// out of the production bundle).
//
// The dirty rows cross stores: the dirty id set is THIS store's (the
// event diffs fold into it), but the rows are the set JOINED with the
// projects store's columns (the name the dialog renders; the same
// DirtyState verdicts `projects_list` serves per row). The load
// therefore reads the projects store on EVERY sync load (a plain read,
// safe during a sync — a warm snapshot could predate the backend's
// last dirty recalc); a failed projects read stands the join DOWN —
// the event-folded set is kept, the rows render from the columns the
// projects store kept, and the refusal stays recorded on that store;
// SINCE T-434/D-439 the envelope renders in the matrix region's alert
// (the projects store's read arm), while THIS store's `joinFailed`
// stays the derived boolean for the pill and the summary caption. The
// projects store's own dirty flags stay read-reconciled (T-153's fold
// owns availability alone; they are THIS store's join input) — SINCE
// T-542/D-478 the matrix's dirty dot follows the verdicts live by
// joining THIS store's set against the served column id (the D-478
// reading ii: one DirtyState cache behind the pill, the dialog and the
// dots — the wire's stated agreement), never through a second,
// projects-side fold.
//
// Load posture (the T-153 machinery, two sources wide): the load reads
// `sync_status` + `sync_last_result` (and the projects store when cold)
// under the generation gate — a read superseded by a later start
// installs nothing and leaves the buffer for the newest generation.
// Every event that arrives while a read is in flight buffers and
// replays over the installed state (an event is newer than the
// snapshot the read installs; the diffs are absolute, so replay is
// order-convergent). A failed read keeps the last good state and
// records the §7.10 envelope for the region's error surface (UI-011's
// presentation is the consuming card's); a rejection that is not an
// envelope is outside the wire contract (a wiring bug): it marks the
// failure without pretending to be a presentable error.
//
// Run posture: `run()` folds the run's own answer — a write newer than
// any snapshot an in-flight read can carry, so it bumps the generation
// (the T-154 rule) before installing. `completed` installs the summary
// and folds the run-dependent status facts (MAIN-027: only a `success`
// verdict moves the derived last-success time; the partial flag reads
// the verdict — this answer IS the newest terminal run), then fires
// the post-run columns read. The per-project stamps (OUT-020/DB-024)
// ride NO §7.10 event — `state://file-changed` carries the §5.7 pair
// alone — so the family's own read is their only live carrier
// (T-452/D-402: the panel's old side-effect reload, re-homed; the
// D-348 reading-2 clarification — the declined load() was declined as
// the FLAGS' mechanism, which the event owns, and the stamps ride no
// event at all). Gate scoping (round-1 P2-1): the read's installs of THIS
// store's facts (status, last result) are generation-gated — a
// superseded read installs nothing here. The COLUMNS' install is the
// projects store's own and ungated (its `load` quirk — D-402's W3),
// so an overlapping OLDER projects read can still land an older
// snapshot over a newer one; gating that install is the projects
// store's recorded follow-up. The D-25
// `needsConfirmation` arm resets the live state and re-reads
// `sync_last_result` (the wire: the gate-stop's row is already
// terminal — the previous summary would be a lie); a failed refresh
// marks the store's failure flags and keeps the last good summary, and
// the outcome still returns. `sync_run`'s refusals return as the
// library store's write posture: `{ ok, error }` to the caller, no
// state touched — except the flag bookkeeping the code names:
// `E_SYNC_RUNNING` means ANOTHER run holds the flag, so the live state
// stays up (its events keep folding); any other failure undoes the
// optimistic run state (nothing is live). The `cancel()` action (T-552,
// §9.4 phase 2 step 3): the mid-run control's send — the three-state
// `sync_cancel` answer narrows through the boundary and returns as a
// STATE, never an error (the run's own `sync_run` answer stays the
// authoritative outcome; the store touches no state here — the latch is
// the backend's, and the panel's state moves when the run's answer
// resolves through `run()`).

import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { ipc } from '../../ipc'
import type { AppErrorWire } from '../../ipc'
import type {
  DirtyEventWire,
  SyncCloseConfirmationEventWire,
  SyncLastResultWire,
  SyncProgressEventWire,
  SyncRunOutcomeWire,
  SyncStatusWire,
} from '../../ipc/contract'
import { useProjectsStore } from '../projects/store'
import { fireAndForget } from '../../lib/fire-and-forget'
import {
  foldDirtyEvent,
  toCancelOutcome,
  toDirtyRows,
  toLastSuccess,
  toProgressView,
  toRunStatus,
  toRunSummary,
} from './mappers'
import type { DirtyRow, SyncCancelOutcomeView, SyncProgressView, SyncRunSummaryView } from './types'

/**
 * The `sync://progress` subscription, as the store consumes it — the
 * minimal shape both backends can provide (the mock bus's accessor
 * today, the facade's `ipc.events` line tomorrow). `onProgress`
 * returns the unsubscribe handle.
 */
export type SyncProgressEvents = {
  readonly onProgress: (listener: (payload: SyncProgressEventWire) => void) => () => void
}

/**
 * The `state://dirty` subscription, as the store consumes it — the
 * same minimal shape (the mock accessor `mockEvents.stateDirty`
 * exists since T-423, bus-backed over the dirty-recalc twin that
 * emits on committed mock mutations and after a mock sync; tests may
 * drive it end to end, or hand-roll a typed bus with the same
 * payload type).
 */
export type DirtyEvents = {
  readonly onDirtyChange: (listener: (payload: DirtyEventWire) => void) => () => void
}

/**
 * The `sync://close-confirmation` subscription (§9.4's closing
 * paragraph; T-205/D-369) — the same minimal shape (the mock bus's
 * accessor exists, no runtime source drives it: the emitting backend
 * is the close interception, D-219). The payload is the UNIT `null`
 * by design (D-219 point 2 — the dialog's content is static
 * localization); it rides the signature for the wire shape and folds
 * nothing.
 */
export type CloseConfirmationEvents = {
  readonly onCloseConfirmation: (
    listener: (payload: SyncCloseConfirmationEventWire) => void,
  ) => () => void
}

/** The `sync_run` call's outcome, as the calling card consumes it. */
export type RunOutcome =
  | {
      readonly ok: true
      readonly kind: 'completed'
      readonly summary: SyncRunSummaryView
    }
  | {
      readonly ok: true
      readonly kind: 'needsConfirmation'
      /** The ids of the projects awaiting the empty-build confirmation. */
      readonly projectIds: readonly string[]
    }
  | { readonly ok: false; readonly error: AppErrorWire | null }

/**
 * Is this rejection the §7.10 envelope the contract promises? The
 * discriminative fields all must hold — an envelope without its params
 * record is not one either (a future AppErrorAlert consumer would
 * render `params` as undefined). (Private copy of T-153's guard: the
 * shared extraction awaits its own card — the stores must not import
 * each other for a helper.)
 */
function asAppErrorWire(value: unknown): AppErrorWire | null {
  if (typeof value !== 'object' || value === null) return null
  const candidate = value as { code?: unknown; message_key?: unknown; params?: unknown }
  const paramsIsRecord =
    typeof candidate.params === 'object' &&
    candidate.params !== null &&
    !Array.isArray(candidate.params)
  return typeof candidate.code === 'string' &&
    typeof candidate.message_key === 'string' &&
    paramsIsRecord
    ? (value as AppErrorWire)
    : null
}

/** The sync store: call `useSyncStore()` inside a Pinia scope. */
export const useSyncStore = defineStore('sync', () => {
  /** Whether a run holds the SYS-004 flag (the panel's aria-disabled button). */
  const isRunning = ref(false)
  /**
   * The live run's progress facts (the phase word and the k-of-N
   * numbers), folded from the `sync://progress` events; null when no
   * run facts are held (idle, or between the optimistic start and the
   * first event — MAIN-026's region shows the animation alone there).
   */
  const progress = ref<SyncProgressView | null>(null)
  /** The last successful sync's instant, RAW (MAIN-027; null before). */
  const lastSuccessAt = ref<string | null>(null)
  /** The same stamp in DISPLAY form (the mapper's src/date rendering). */
  const lastSuccessAtLabel = ref<string | null>(null)
  /** §9.4 phase 4 step 4's "Last attempt: partial" fact. */
  const lastAttemptPartial = ref(false)
  /**
   * The last attempt's summary view-model (the summary dialog's data);
   * null when no terminal run exists yet (`noRuns`) or nothing loaded.
   */
  const lastRun = ref<SyncRunSummaryView | null>(null)
  /**
   * The dirty project ids (DB-021), folded from the `state://dirty`
   * diffs over the read-backed initialization. Replaced wholesale on
   * every fold (a new Set — the reads and the computed rows stay pure).
   * SINCE T-542/D-478 this set is the matrix column dots' carrier too:
   * the header joins it by the served column id, so the pill, the
   * dialog and the dots read ONE DirtyState cache (the wire's stated
   * agreement) — the dot consults the pill's own trust boundary
   * (`loaded && !loadFailed && !joinFailed`): a load that returned
   * before re-deriving this set leaves it unknown-claimed, and the
   * dot falls back to the read-derived flags beside it.
   */
  const dirtyIds = ref<ReadonlySet<string>>(new Set())
  /** A load() call has settled (successfully or not). */
  const loaded = ref(false)
  /** The failed read's §7.10 envelope, when the contract held. */
  const loadError = ref<AppErrorWire | null>(null)
  /** A read failed — set even when the rejection was not an envelope. */
  const loadFailed = ref(false)
  /**
   * While a load is in flight, event payloads buffer instead of folding
   * (an event is newer than the snapshot being installed — see `load`).
   * The flags stay up until the NEWEST in-flight read settles, not
   * merely until one does (the generation gate below).
   */
  let loading = false
  const pendingProgress: SyncProgressEventWire[] = []
  const pendingDirty: DirtyEventWire[] = []
  /**
   * The read generations, for overlap: `load` #N is superseded the
   * moment #N+1 starts, and only the newest generation performs the
   * aftermath (install semantics stay the caller's; the buffers must
   * not drain, and `loading` must not drop, while ANY read is live —
   * an event folded into a superseded snapshot would be lost to the
   * newer read's install, and the events do not re-emit). The direct
   * installs of `run()` bump the gate too: a run's own answer is newer
   * than any snapshot an in-flight read can carry (the T-154 rule).
   */
  let loadGeneration = 0

  /**
   * Whether the store has folded a terminal `sync_run` answer that
   * took the live state down (the completed arm's reconciliation, the
   * needsConfirmation reset, or the nothing-is-live failure undo) and
   * no newer liveness fact has superseded it (the optimistic start of
   * a new attempt; a read installing `is_running: true`). The answer
   * is then the NEWEST fact in the store: a progress tick arriving
   * afterwards is a delivery-reordered straggler of the finished run —
   * the emission order is recorded upstream (nothing emits after the
   * finish tick, D-407), but the transport's delivery order is
   * recorded by nobody, so the store defends itself and drops the
   * straggler (D-431). Deliberately NOT keyed on `isRunning` alone:
   * the same false state is also the pre-first-run world's, where a
   * tick still is the liveness proof (SYS-003) and folds.
   */
  let runConcluded = false

  const projectsStore = useProjectsStore()

  /**
   * Whether the LAST settled load's projects read failed: the dirty
   * join stood down (the store header's posture — the event-folded
   * set is kept, and on a cold start that set is EMPTY), so the dirty
   * count is not a fact anyone served. A consumer rendering the count
   * must not claim it — the panel hides the pill while this holds
   * (the refusal is recorded on the projects store; SINCE T-434/D-439
   * its envelope renders in the matrix region's alert, and this
   * boolean stays the pill's derived fact). The
   * fact follows the load's generation gate (a superseded read
   * installs nothing) and is additive: no existing fact changes.
   */
  const joinFailed = ref(false)

  /**
   * The `sync://close-confirmation` ask, folded from the store's third
   * seam (§9.4's closing paragraph; T-205/D-369): the backend
   * intercepted a close during a sync and the answer has not been given
   * yet. Consumed by the answers, never by reads — no buffering, no
   * generation gate (the ask is not state a `sync_status` snapshot can
   * supersede; D-369 reading 1). Confirm clears it after
   * `sync_confirm_exit` resolves; dismissing clears it and sends
   * nothing; a second event while it stands is the idempotent no-op.
   * The shell's ask watcher is `immediate` (D-369 reading 5, round-1
   * P2-2): a fact folded before the shell's setup still opens the ask
   * at mount, so THIS seam carries no subscribe-before-first-load
   * order — the D-348 reading-5 order belongs to the diff seams alone.
   */
  const closeConfirmationPending = ref(false)

  /**
   * The dirty rows: the set joined with the projects store's columns,
   * in the columns' wire order (ALG-001). An id the columns do not
   * hold yields no row (the benign race; ./mappers `toDirtyRows`).
   */
  const dirtyRows = computed<readonly DirtyRow[]>(() =>
    toDirtyRows(projectsStore.columns, dirtyIds.value),
  )

  /**
   * MAIN-024's counter pill: the dirty ROWS' count — the pill and the
   * "Unsynced changes" dialog are the same number by construction. The
   * raw set's size would count ids the dialog can never render: the
   * backend prunes archived projects from its verdict cache WITHOUT
   * emitting (dirty_recalc's own no-emit rule — an archived project has
   * no column to mark), so a set member can outlive its column until
   * the next read re-derives the set; counting the rows keeps MAIN-024
   * and MAIN-026 in lockstep through exactly that window.
   */
  const dirtyCount = computed(() => dirtyRows.value.length)

  /**
   * Retires the load era: invalidates every read started before this
   * line (their snapshots predate what follows), ends the buffering
   * window and settles what it held. The buffered PROGRESS payloads
   * are dropped and RETURNED — transient facts of an era the run's own
   * answer supersedes (folding a pre-run phase into a post-run world
   * would resuscitate a dead run) — but a refusal that proves ANOTHER
   * run is live proves the era's payloads were that run's, and the
   * caller replays them. The buffered DIRTY diffs fold live — absolute
   * verdicts, order-convergent whenever they land. `loading` drops so
   * events fold directly again: unlike the projects store, whose bumps
   * always precede a newer read, a run bumps without starting one —
   * the newest-generation duties fall to the run itself, or the
   * buffering window would strand and swallow every later event.
   */
  function retireEra(): SyncProgressEventWire[] {
    loadGeneration += 1
    const droppedProgress = pendingProgress.splice(0)
    for (const payload of pendingDirty.splice(0)) applyDirtyLive(payload)
    loading = false
    // The run's folds settled the store's facts: the surface gate on
    // `loaded` opens with them (a run superseding the ONLY in-flight
    // read must not leave the region on its skeleton).
    loaded.value = true
    return droppedProgress
  }

  /**
   * Installs a `sync_status` answer's facts. `isRunning: false` also
   * retires the live progress (the run is over — no event will fire);
   * a true answer keeps whatever the events folded (a load during a
   * live run must not blank the region mid-run) and supersedes any
   * folded run conclusion — the world is live again, ticks fold (see
   * `applyProgress`, D-431).
   */
  function installStatus(wire: SyncStatusWire): void {
    const view = toRunStatus(wire)
    isRunning.value = view.isRunning
    lastSuccessAt.value = view.lastSuccessAt
    lastSuccessAtLabel.value = view.lastSuccessAtLabel
    lastAttemptPartial.value = view.lastAttemptPartial
    if (!view.isRunning) {
      progress.value = null
    } else {
      runConcluded = false
    }
  }

  /**
   * Installs a `sync_last_result` answer: the completed arm maps to the
   * summary view-model (the run-level §10 code the cold-start read adds
   * rides along); `noRuns` clears it — the honest pre-first-run panel.
   */
  function installLastResult(wire: SyncLastResultWire): void {
    lastRun.value =
      wire.outcome === 'completed' ? toRunSummary(wire.summary, wire.error_code) : null
  }

  /**
   * Loads the panel's facts: `sync_status` + `sync_last_result`, with
   * the dirty set re-derived from the projects store's columns (the
   * same DirtyState cache the wire aggregates — the read is the truth
   * the events refine). The projects read runs on EVERY sync load (see
   * below for why a warm store is not enough); its failure is ITS
   * flag — the join keeps the folded set instead of re-deriving.
   *
   * Ordering rule (the load/fold interleaving): every event that
   * arrives while a read is in flight buffers and replays over the
   * installed state — progress after the status install (a stale
   * `is_running: false` must not bury a live region), dirty after the
   * set initialization (a diff newer than the read's snapshot must not
   * be lost to it). The replay runs even on a failed read, over the
   * kept state. Overlapping reads are the generation-gated case: only
   * the newest generation drains the buffers and drops `loading`.
   */
  async function load(): Promise<void> {
    loading = true
    const generation = ++loadGeneration
    try {
      // The join needs CURRENT columns: the projects read runs on every
      // sync load (a plain read, safe during a sync — the command's own
      // contract, pinned in ipc_tests). A warm store's snapshot could
      // predate the backend's last dirty recalc (DB-022 recalculates in
      // the background; nothing re-triggers a projects read), and the
      // sync read beside it carries fresher verdicts — the second-hand
      // read must not win over the first-hand one. Its failure is ITS
      // flag: the join then keeps whatever the events folded instead of
      // re-deriving over a kept-or-empty list.
      await projectsStore.load()
      const joinUsable = !projectsStore.loadFailed
      let status: SyncStatusWire
      let lastResult: SyncLastResultWire
      try {
        ;[status, lastResult] = await Promise.all([
          ipc.commands.syncStatus(),
          ipc.commands.syncLastResult(),
        ])
      } catch (caught: unknown) {
        // A superseded read's failure marks nothing: the newest
        // generation's outcome — a run's folds included — is the state
        // that stands.
        if (generation !== loadGeneration) return
        loadError.value = asAppErrorWire(caught)
        loadFailed.value = true
        return
      }
      // The install is generation-gated too: this store's state has a
      // SECOND writer — `run()`'s direct folds, whose answers are newer
      // than any snapshot an in-flight read can carry. A read
      // superseded by a run (or by a newer read) installs nothing; the
      // newest generation's install is the state that stands.
      if (generation !== loadGeneration) return
      installStatus(status)
      installLastResult(lastResult)
      // The join's own fact rides the same gate: a failed projects
      // read stands the join down for THIS load (the count is then
      // the folded set, unknown-claimed — see joinFailed's doc); a
      // successful one re-arms it.
      joinFailed.value = !joinUsable
      if (joinUsable) {
        dirtyIds.value = new Set(
          projectsStore.columns.filter((column) => column.dirty).map((column) => column.id),
        )
      }
      loadError.value = null
      loadFailed.value = false
    } finally {
      // The aftermath belongs to the newest generation alone: a
      // superseded read leaves `loading` up and the buffers untouched
      // for the read that will actually install last.
      if (generation === loadGeneration) {
        loaded.value = true
        loading = false
        for (const payload of pendingProgress.splice(0)) applyProgress(payload)
        for (const payload of pendingDirty.splice(0)) applyDirty(payload)
      }
    }
  }

  /**
   * Folds one `sync://progress` payload into the live run's facts: the
   * phase and the k-of-N numbers install wholesale (one event, one
   * scale — MAIN-026's region reads one scale per run). Liveness: a
   * payload folds into a run the store already knows live, or proves
   * liveness itself while no terminal `sync_run` answer has folded
   * (SYS-003: progress fires only under a live run — `isRunning` flips
   * true with it). Once the run's own answer has folded the live state
   * down (`runConcluded`), arrival no longer proves liveness: the
   * emission order is recorded upstream (D-407) but the transport's
   * delivery order is recorded by nobody, so a tick arriving then is a
   * reordered straggler of the finished run and DROPS — the answer is
   * the newest fact in the store, and folding the straggler would
   * resurrect a dead run's region and lock the panel's Run button
   * until the next load (D-431). The drop is silent: a tick carries no
   * error surface to report. A payload whose numbers disagree is a
   * contract bug: the mapper throws loudly.
   *
   * While a load is in flight the payload is BUFFERED, not folded: the
   * event is newer than the `is_running` snapshot the read installs, so
   * after the read installs its facts the buffer replays over them (see
   * `load`) — a run that started mid-load is never buried by it.
   */
  function applyProgress(payload: SyncProgressEventWire): void {
    if (loading) {
      pendingProgress.push(payload)
      return
    }
    if (!isRunning.value && runConcluded) {
      // The terminal answer is the newest fact (D-431): the straggler
      // of the finished run resurrects nothing.
      return
    }
    progress.value = toProgressView(payload)
    isRunning.value = true
  }

  /**
   * Folds one `state://dirty` diff into the dirty id set (absolute
   * verdicts, ./mappers `foldDirtyEvent`): admit, remove, last-wins per
   * id. An id the columns do not hold stays in the set but yields no
   * row (the benign race, ./mappers `toDirtyRows`), reconciled by the
   * next read.
   */
  function applyDirtyLive(payload: DirtyEventWire): void {
    dirtyIds.value = foldDirtyEvent(dirtyIds.value, payload)
  }

  /**
   * The subscription's entry: while a load is in flight the diff is
   * BUFFERED, not folded — the event is newer than the read's column
   * snapshot, so after the read re-derives the set the buffer replays
   * over it (see `load`) — a verdict change that lands mid-load is
   * never lost to the install.
   */
  function applyDirty(payload: DirtyEventWire): void {
    if (loading) {
      pendingDirty.push(payload)
      return
    }
    applyDirtyLive(payload)
  }

  /** The progress subscription's unsubscribe handle; null while not watching. */
  let progressUnlisten: (() => void) | null = null
  /** The dirty subscription's unsubscribe handle; null while not watching. */
  let dirtyUnlisten: (() => void) | null = null

  /**
   * Subscribes the store to the progress event through the given seam.
   * A second call replaces the previous subscription (the old handle is
   * stopped first — one listener at a time).
   */
  function watchProgress(events: SyncProgressEvents): void {
    stopProgressWatching()
    progressUnlisten = events.onProgress((payload) => applyProgress(payload))
  }

  /** Stops the progress subscription (idempotent). */
  function stopProgressWatching(): void {
    if (progressUnlisten !== null) {
      progressUnlisten()
      progressUnlisten = null
    }
  }

  /**
   * Subscribes the store to the dirty event through the given seam.
   * A second call replaces the previous subscription (one listener).
   */
  function watchDirty(events: DirtyEvents): void {
    stopDirtyWatching()
    dirtyUnlisten = events.onDirtyChange((payload) => applyDirty(payload))
  }

  /** Stops the dirty subscription (idempotent). */
  function stopDirtyWatching(): void {
    if (dirtyUnlisten !== null) {
      dirtyUnlisten()
      dirtyUnlisten = null
    }
  }

  /** The close-confirmation subscription's unsubscribe handle; null while not watching. */
  let closeConfirmationUnlisten: (() => void) | null = null

  /**
   * Folds one `sync://close-confirmation` ask into the pending fact.
   * The unit payload carries nothing to fold (D-219 point 2) — its
   * arrival IS the fact; a second ask while the fact stands is the
   * idempotent no-op (the dialog owner's watcher re-shows nothing).
   */
  function applyCloseConfirmation(): void {
    closeConfirmationPending.value = true
  }

  /**
   * Subscribes the store to the close-confirmation ask through the
   * given seam. A second call replaces the previous subscription (the
   * old handle is stopped first — one listener at a time).
   */
  function watchCloseConfirmation(events: CloseConfirmationEvents): void {
    stopCloseConfirmationWatching()
    closeConfirmationUnlisten = events.onCloseConfirmation(() => applyCloseConfirmation())
  }

  /** Stops the close-confirmation subscription (idempotent). */
  function stopCloseConfirmationWatching(): void {
    if (closeConfirmationUnlisten !== null) {
      closeConfirmationUnlisten()
      closeConfirmationUnlisten = null
    }
  }

  /**
   * Answers the ask with the confirmed exit (§9.4: "The app finishes
   * the current atomic write and then exits"): `sync_confirm_exit`
   * sent, and the fact clears ONLY once the command resolves — the
   * command's acceptance is the backend's wait-and-exit contract
   * (D-219 point 3), the closing itself is the backend's. A rejection
   * leaves the fact standing (the ask is unanswered): the wire's only
   * `Err` is D-219's missing-state fallback — a wiring-bug class with
   * no designed error surface, so the ask simply stays answerable.
   * The rejection propagates to the caller.
   */
  async function confirmExit(): Promise<void> {
    await ipc.commands.syncConfirmExit()
    closeConfirmationPending.value = false
  }

  /**
   * Answers the ask with the decline (§9.4's ask is about the exit;
   * declining it continues the app): the fact clears and NOTHING is
   * sent — no command, no cancellation, the run continues untouched.
   */
  function dismissCloseConfirmation(): void {
    closeConfirmationPending.value = false
  }

  /**
   * Runs a sync (§9.4 through `sync_run`): the whole pipeline behind
   * one command answer, folded back into the store's state.
   *
   * The live state flips optimistically at the start (the panel's
   * aria-disabled button and empty progress region must not wait for the
   * first event) and the wire reconciles every exit:
   *
   * - `completed` — the summary installs (the run-level code is null:
   *   the run's own answer carries none) and the run-dependent status
   *   facts fold from the verdict without a second read: this answer
   *   IS the newest terminal run, so `lastAttemptPartial` reads the
   *   verdict and a `success` moves the derived last-success stamp to
   *   the run's own `finished_at` (MAIN-027's rule). The live state
   *   resets (the flag is free, the events stop).
   * - `needsConfirmation` (the D-25 gate) — the run stopped before the
   *   backups and its row is ALREADY terminal (an aborted attempt):
   *   the live state resets, the needing projects' ids return to the
   *   caller, and `sync_last_result` re-reads so the stored summary is
   *   the gate-stop's row, not the previous attempt's (the wire's
   *   newest terminal run); `lastAttemptPartial` falls with the
   *   outcome itself — the answer kind proves the newest terminal
   *   verdict is `aborted`, so a prior partial attempt's flag may not
   *   survive it (§9.4 phase 4 step 4 reads the NEWEST attempt). A
   *   failed refresh marks the store's failure flags and keeps the
   *   last good summary — the outcome still returns.
   * - a refusal — returned as `{ ok, error }` (the interaction-
   *   scoped presentation is the calling card's). `E_SYNC_RUNNING`
   *   means another run holds the flag: the live state stays up (its
   *   events keep folding — the optimistic guess was accidentally
   *   right, down to restoring the region the optimistic start
   *   blanked). Any other failure undoes the optimistic state (nothing
   *   is live).
   *
   * Every direct install here is a write newer than any snapshot an
   * in-flight read can carry: `retireEra` invalidates the reads at the
   * start and again before each install (the T-154 rule), so a
   * superseded read's install skips entirely — its snapshot predates
   * the answer being folded. The fold itself is throw-safe: the
   * mappers throw on a wire lie by design, and the optimistic flip
   * reconciles on THAT exit too (a wedged aria-disabled button would be
   * the louder lie).
   */
  async function run(confirmEmpty?: boolean | null): Promise<RunOutcome> {
    isRunning.value = true
    // A new attempt begins: its ticks fold live again — the optimistic
    // flip supersedes any previously folded conclusion (D-431).
    runConcluded = false
    // The optimistic start blanks the region (a stale k-of-N must not
    // flash under the new run) — but if the answer proves ANOTHER run
    // holds the flag, the blanked region was that run's: restore the
    // newest fact known for it, never a stale snapshot over a newer
    // fold.
    const suspendedProgress = progress.value
    progress.value = null
    const eraProgress = retireEra()
    let outcome: SyncRunOutcomeWire
    try {
      outcome = await ipc.commands.syncRun(confirmEmpty ?? null)
    } catch (caught: unknown) {
      const error = asAppErrorWire(caught)
      if (error?.code === 'E_SYNC_RUNNING') {
        // Another run holds the flag and its events fold. The region:
        // a fold during the await is the newest fact and stands; else
        // the era's buffered payloads replay (the refusal proved they
        // were the LIVE run's, not a superseded era's — newest last);
        // else the optimistic blank undoes. Never a stale snapshot.
        if (progress.value === null) {
          for (const payload of eraProgress) applyProgress(payload)
          if (progress.value === null) progress.value = suspendedProgress
        }
      } else {
        // Nothing is live: undo the optimistic flip — the answer is
        // the newest fact, so late stragglers of older runs drop.
        isRunning.value = false
        progress.value = null
        runConcluded = true
      }
      return { ok: false, error }
    }
    // The answer is the newest fact in the store: nothing that started
    // before this line may install over it.
    retireEra()
    if (outcome.outcome === 'needsConfirmation') {
      isRunning.value = false
      progress.value = null
      // The gate-stop's row is already terminal: this answer concluded
      // the run — late stragglers drop (see `applyProgress`, D-431).
      runConcluded = true
      // The gate-stop's run row is already terminal: re-read so the
      // stored summary is THE newest attempt, not the previous one.
      // The read installs under its own fresh generation AND the
      // install re-checks it — the bump keeps older reads out, but a
      // run or load settling DURING this read is newer than its
      // answer, and the same second-writer rule applies to this one.
      const refreshGeneration = ++loadGeneration
      // The answer kind is itself the partial fact: the gate-stop's
      // newest terminal verdict is contractually `aborted` (§9.4 phase
      // 1 step 6 — the run stopped before the backups), so a prior
      // attempt's partial flag may not survive it, refresh or not.
      lastAttemptPartial.value = false
      let refreshed: SyncLastResultWire
      try {
        refreshed = await ipc.commands.syncLastResult()
      } catch (caught: unknown) {
        // The REFUSAL is the refresh's failure — a mapper throw is
        // not: the narrowing try spans the await alone (the main
        // load's shape), so a wire lie in the refreshed summary
        // propagates loudly instead of disguising itself as a read
        // failure.
        if (refreshGeneration === loadGeneration) {
          loadError.value = asAppErrorWire(caught)
          loadFailed.value = true
        }
        return { ok: true, kind: 'needsConfirmation', projectIds: outcome.projects }
      }
      if (refreshGeneration === loadGeneration) {
        installLastResult(refreshed)
        // The refresh is the store's most recent read attempt: its
        // success is the failure flags' truth too (a prior failed
        // load's stale envelope would outlive the recovery).
        loadError.value = null
        loadFailed.value = false
      }
      return { ok: true, kind: 'needsConfirmation', projectIds: outcome.projects }
    }
    try {
      const summary = toRunSummary(outcome.summary, null)
      lastRun.value = summary
      lastAttemptPartial.value = summary.verdict === 'partial'
      if (summary.verdict === 'success' && summary.finishedAt !== null) {
        const stamp = toLastSuccess(summary.finishedAt)
        lastSuccessAt.value = stamp.raw
        lastSuccessAtLabel.value = stamp.label
      }
      // The post-run columns read (T-452, the D-402 ruling): the run's
      // own answer carries the summary and the derived status facts,
      // but the per-project stamps (OUT-020/DB-024) ride NO event —
      // `state://file-changed` carries the §5.7 pair alone — so the
      // columns' `last_synced_at` reach the store only through
      // `projects_list`. The refresh is THIS family's designated
      // post-run step (the D-339 reading-5 reload, re-homed from the
      // panel: every run entry gets it structurally, and the "the
      // panel is the only run starter" convention stops being
      // load-bearing). Fire-and-forget: the outcome returns now. This
      // store's facts install from the newest generation only (a
      // yet-newer run or read supersedes this one); the columns'
      // install is the projects store's own ungated one (D-402's W3 —
      // the recorded follow-up), so an older overlapping projects read
      // can still land an older snapshot. Fire-and-forget through the
      // helper (D-435): a contract-bug rejection is console-logged at
      // the one seam, never an unhandled rejection.
      fireAndForget(load())
      return { ok: true, kind: 'completed', summary }
    } finally {
      // The optimistic flip reconciles on EVERY exit — the mapper
      // throw included (a wire lie throws loudly, but the panel's
      // aria-disabled button must not wedge with it). The run's own answer
      // concluded the run: the newest fact — late stragglers drop
      // (see `applyProgress`, D-431).
      isRunning.value = false
      progress.value = null
      runConcluded = true
    }
  }

  /**
   * Sends the mid-run cancel request (§9.4 phase 2 step 3, §7.10's
   * `sync_cancel`; T-552): latching the token IS the pipeline's own
   * single check, so there is no second cancellation path and nothing
   * to fold — the answer is the three-state outcome (see
   * `SyncCancelOutcomeView`), a state never an `Err` (the wire's only
   * rejection is the managed slot's missing-state fallback, a wiring
   * bug that propagates like `confirmExit`'s). The store touches NO
   * state here: the latch is the backend's, and the panel's world
   * moves when the run's own `sync_run` answer resolves through
   * `run()` — the authoritative outcome in every arm (a cancelled run
   * answers the `aborted` summary; a tooLate one finishes on its own;
   * nothingToCancel converged).
   */
  async function cancel(): Promise<SyncCancelOutcomeView> {
    return toCancelOutcome(await ipc.commands.syncCancel())
  }

  return {
    isRunning,
    progress,
    lastSuccessAt,
    lastSuccessAtLabel,
    lastAttemptPartial,
    lastRun,
    loaded,
    loadError,
    loadFailed,
    joinFailed,
    dirtyIds,
    dirtyCount,
    dirtyRows,
    load,
    run,
    cancel,
    closeConfirmationPending,
    confirmExit,
    dismissCloseConfirmation,
    watchProgress,
    stopProgressWatching,
    watchDirty,
    stopDirtyWatching,
    watchCloseConfirmation,
    stopCloseConfirmationWatching,
  }
})
