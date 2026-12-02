// The projects store (T-153): the projects state and the Projects-
// section command calls — `projects_list` and the `state://project-
// availability` (§7.10, D-09/D-112) and `state://file-changed` (§5.7,
// SYS-008, T-102/D-137) subscriptions, plus the write family's wire
// relays (T-177's Locate/Archive pair, T-179's `projects_reorder`).
//
// The boundary rules (the 2026-11-26 architecture review, binding for
// T-154…T-156 too):
// - The store serves ONLY view-models (src/stores/projects/types.ts);
//   the wire → view-model mapping lives in ./mappers (pure, table-
//   tested) and nothing raw crosses out of here.
// - Identity is the row `id` everywhere — keys, lookup, event folding —
//   never a display name (D-112 built the event's payload around it).
// - Stamps leave only in display form, formatted by src/date inside the
//   mapper; the raw DB-002 strings stay on the wire side.
//
// The events seam: the store takes each subscription as a parameter
// (`watchAvailability`, `watchFileChanges`): the shell's wiring (T-455)
// passes the facade's `ipc.events` accessors (`src/ipc/events`,
// T-417/D-373 — serving both backends), and the tests pass the mock
// bus's accessors
// (`mockEvents.stateProjectAvailability`, `mockEvents.stateFileChanged`)
// — the same payload types either way.
// The wiring order the facade card must keep: SUBSCRIBE BEFORE THE
// FIRST LOAD — neither event family re-emits on unchanged (D-112;
// D-298's diff contract), so a diff landing between the read's
// snapshot and the subscription would be lost, not replayed. SINCE
// T-281 (D-401) the file-changed registration also RE-READS the
// columns (D-144's round-1 P3-5: events emitted before the listener
// registered are not replayed by Tauri), so that family reconciles
// its own pre-registration window; the availability subscription
// still wants the subscribe-before-load order. The buffering below
// covers only the window AFTER `watchX` and while a read is in
// flight. The store itself imports no bindings and no mock
// module (the mock layer must stay out of the production bundle).
//
// Failure posture: a failed `projects_list` keeps the last good list
// (a stale truth beats no truth — the availability subscription keeps
// refining it) and records the §7.10 envelope for the region's error
// surface (UI-011's presentation is the consuming card's). A rejection
// that is not an envelope is outside the wire contract (a wiring bug):
// it marks the failure without pretending to be a presentable error.
//
// The store loads the ACTIVE columns only (`projects_list(null)`, the
// wire's default read — ALG-001's order): the matrix's need. SINCE
// T-439 (D-396 reading 1) it also serves the include_archived read
// (`loadArchived`, D-10's assigned widening): the archived window's
// rows and — since T-470/D-422 — the Diagnostics section's name
// snapshot (the section's own mount trigger), folded by
// `toArchivedRows` — DB-014's first-class identity.

import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { asAppErrorWire, ipc } from '../../ipc'
import type { AppErrorWire } from '../../ipc'
import type {
  FileChangedEventWire,
  ProjectAvailabilityEventWire,
  ProjectColumnEntryWire,
} from '../../ipc/contract'
import {
  applyAvailabilityChange,
  applyProjectFileChange,
  toArchivedRows,
  toProjectList,
} from './mappers'
import type { ArchivedRow, ProjectColumn } from './types'

/**
 * The `state://project-availability` subscription, as the store
 * consumes it — the minimal shape both backends can provide (the mock
 * bus's accessor in the tests, the facade's `ipc.events` accessor in
 * the app wiring — T-417/D-373 landed; the wiring card passes it).
 * `onAvailabilityChange` returns the unsubscribe handle.
 */
export type AvailabilityEvents = {
  readonly onAvailabilityChange: (
    listener: (payload: ProjectAvailabilityEventWire) => void,
  ) => () => void
}

/**
 * The `state://file-changed` subscription, as the store consumes it —
 * the same minimal shape (D-298's recorded consumer idiom: the
 * `onAvailabilityChange`/`onDirtyChange` field named after the camelCase
 * wire accessor, the unsubscribe handle returned).
 */
export type FileChangedEvents = {
  readonly onFileChanged: (listener: (payload: FileChangedEventWire) => void) => () => void
}

/**
 * A write command's outcome, as the calling card consumes it — the
 * library store's `WriteOutcome` twin (the fourth copied shape of the
 * same family; the domains stay decoupled, the stores share only the
 * posture): `{ ok: true }` on a committed write, the §7.10 envelope
 * (or null — a non-envelope rejection is a wiring bug, not a
 * presentable error) otherwise.
 *
 * The envelope guard is the FACADE's canonical `asAppErrorWire`
 * (src/ipc/index.ts — the D-282 lift's own note: the local twins
 * re-point in their own cards' pass; T-439 is this store's).
 */
export type WriteOutcome =
  { readonly ok: true } | { readonly ok: false; readonly error: AppErrorWire | null }

/** The projects store: call `useProjectsStore()` inside a Pinia scope. */
export const useProjectsStore = defineStore('projects', () => {
  /** The active columns, in wire order (`sort_order`, ALG-001). */
  const columns = ref<readonly ProjectColumn[]>([])
  /**
   * The archived rows, in wire order (T-439/D-396 reading 1 — the
   * include_archived read's fold, DB-014's first-class identity). The
   * identity facts only: the column form serves nothing else for an
   * archived row (no path, no origin, no stamp — the archived window
   * fetches the display facts itself, per row).
   */
  const archived = ref<readonly ArchivedRow[]>([])
  /**
   * The archived read has settled (successfully or not) — the store
   * read's own settled marker. App-scoped: it stays set across
   * openings, so it gates nothing on its own — the archived window's
   * empty claim is the window's opening-scoped `settled` flag beside
   * `archivedFailed` (the round-1 P2-1).
   */
  const archivedLoaded = ref(false)
  /** The failed archived read's §7.10 envelope, when the contract held. */
  const archivedError = ref<AppErrorWire | null>(null)
  /**
   * The archived read failed — set even when the rejection was not an
   * envelope (the empty claim never renders over a failed read).
   */
  const archivedFailed = ref(false)
  /** A load() call has settled (successfully or not). */
  const loaded = ref(false)
  /** The failed read's §7.10 envelope, when the contract held. */
  const loadError = ref<AppErrorWire | null>(null)
  /** A read failed — set even when the rejection was not an envelope. */
  const loadFailed = ref(false)
  /**
   * The failed write's §7.10 envelope, when the contract held — the
   * `loadError` twin for the write family (T-177's Locate/Archive
   * relays). The surface is the region alert (App.vue's flows region,
   * the add/scan flows' idiom): each write start clears the ref (the
   * previous attempt's error stops showing the moment the user asks
   * again), so a stale refusal can neither hide the new attempt's own
   * nor resurrect under it.
   */
  const writeError = ref<AppErrorWire | null>(null)
  /**
   * While a read is in flight, event diffs buffer instead of folding
   * (an event is newer than the snapshot being installed — see
   * `load`). The flag stays up until the NEWEST in-flight read
   * settles, not merely until one does (the generation gate below).
   */
  let loading = false
  const pendingDiffs: ProjectAvailabilityEventWire[] = []
  /** The file-changed family's half of the same buffering rule. */
  const pendingFileChanges: FileChangedEventWire[] = []
  /**
   * The read generations, for overlap: `load` #N is superseded the
   * moment #N+1 starts, and only the newest generation performs the
   * aftermath (install semantics stay the caller's; the buffer must
   * not drain, and `loading` must not drop, while ANY read is live —
   * a diff folding into a superseded snapshot would be lost to the
   * newer read's install, and D-112 does not re-emit).
   */
  let loadGeneration = 0

  /** O(1) id lookup over the current columns (the identity rule). */
  const byId = computed(() => new Map(columns.value.map((column) => [column.id, column])))

  /**
   * Loads the active columns through `projects_list` and maps them to
   * view-models. The read is safe during a sync (the command's own
   * contract); a failure keeps the previous list and records the error.
   *
   * Ordering rule (the load/fold interleaving): every diff that arrives
   * while a read is in flight buffers and replays over the installed
   * list — an event is newer than the snapshot the read installs (the
   * read probes each folder fresh, and the §5.7 verdicts read the watch
   * cache's snapshot — `projects_list`'s own contract — so a verdict
   * older than an event's is contained in the answer; only the
   * post-read window needs the replay, and neither event re-emits on
   * unchanged, so a lost diff would otherwise stick). The replay runs
   * even on a failed read, over the kept list. Overlapping reads are
   * the generation-gated case (the archived read's rule, `loadArchived`,
   * mirrored here since the T-281 review's P2-1): a read is superseded
   * by any later start, and only the newest generation installs its
   * answer, drains the buffers and drops `loading` — a superseded read
   * records nothing (its failure included), so a stale snapshot cannot
   * land last and bury a fresh install, and a diff is never folded into
   * a superseded snapshot for the newer install to bury. A mapper throw
   * is a contract bug: it propagates loudly, never disguised as a read
   * failure.
   */
  async function load(): Promise<void> {
    loading = true
    const generation = ++loadGeneration
    try {
      let entries: ProjectColumnEntryWire[]
      try {
        entries = await ipc.commands.projectsList(null)
      } catch (caught: unknown) {
        if (generation !== loadGeneration) return
        loadError.value = asAppErrorWire(caught)
        loadFailed.value = true
        return
      }
      if (generation !== loadGeneration) return
      columns.value = toProjectList(entries)
      loadError.value = null
      loadFailed.value = false
    } finally {
      // The aftermath belongs to the newest generation alone: a
      // superseded read leaves `loading` up and the buffers untouched
      // for the read that will actually install last.
      if (generation === loadGeneration) {
        loaded.value = true
        loading = false
        for (const diff of pendingDiffs.splice(0)) applyAvailability(diff)
        for (const payload of pendingFileChanges.splice(0)) applyFileChange(payload)
      }
    }
  }

  /**
   * Folds one `state://project-availability` diff into the state, by
   * id: only the availability half of each named row moves, the status
   * recomputes from the new verdict plus the row's other flags
   * (./mappers `applyAvailabilityChange`). Changes for ids the store
   * does not hold are dropped — a benign race under the event's
   * at-least-once delivery (a row archived between the read and the
   * event), reconciled by the next `projects_list` (D-112: the read is
   * the truth). A duplicate id inside one payload keeps the last
   * verdict, like one backend pass's net effect.
   *
   * While a load is in flight the diff is BUFFERED, not folded: the
   * event is newer than the read's snapshot, so after the read
   * installs its list the buffer replays over it (see `load`) — a diff
   * that arrives mid-load is never lost to the install.
   */
  function applyAvailability(payload: ProjectAvailabilityEventWire): void {
    if (loading) {
      pendingDiffs.push(payload)
      return
    }
    if (payload.changes.length === 0) return
    const overrides = new Map<string, ProjectAvailabilityEventWire['changes'][number]>()
    for (const change of payload.changes) overrides.set(change.project_id, change)
    let touched = false
    const next = columns.value.map((column) => {
      const change = overrides.get(column.id)
      if (change === undefined) return column
      touched = true
      return applyAvailabilityChange(column, change)
    })
    if (touched) columns.value = next
  }

  /**
   * Folds one `state://file-changed` diff into the state, by id: only
   * the §5.7 watch pair of each named row moves, the status recomputes
   * from the new pair plus the row's other verdicts (./mappers
   * `applyProjectFileChange` — the dirty flag and the availability
   * verdict are the other services' truths, never this event's writes).
   * Changes for ids the store does not hold are dropped — a benign race
   * under the event's at-least-once delivery (a row archived between
   * the read and the event), reconciled by the next `projects_list`
   * (the read serves the same watch cache's snapshot — the read is the
   * truth). A duplicate id inside one payload keeps the last pair,
   * like one backend pass's net effect.
   *
   * While a load is in flight the diff is BUFFERED, not folded: the
   * event is newer than the read's snapshot, so after the read
   * installs its list the buffer replays over it (see `load`) — a diff
   * that arrives mid-load is never lost to the install.
   */
  function applyFileChange(payload: FileChangedEventWire): void {
    if (loading) {
      pendingFileChanges.push(payload)
      return
    }
    if (payload.changes.length === 0) return
    const overrides = new Map<string, FileChangedEventWire['changes'][number]>()
    for (const change of payload.changes) overrides.set(change.project_id, change)
    let touched = false
    const next = columns.value.map((column) => {
      const change = overrides.get(column.id)
      if (change === undefined) return column
      touched = true
      return applyProjectFileChange(column, change)
    })
    if (touched) columns.value = next
  }

  /** The live subscription's unsubscribe handle; null while not watching. */
  let unlisten: (() => void) | null = null

  /**
   * `dialog_pick_folder` for the header's Locate flow (T-177, D-09):
   * the picked path, or null. The dialog's cancel answers null (the
   * wire's own "nothing on cancel" shape) AND so does a refused pick —
   * the pick is a Result command too (the canonicalize race answers
   * `E_PROJECT_UNAVAILABLE`, the encoding gate its own code), and its
   * contract-holding envelope is recorded into `writeError` for the
   * region alert before the null returns, so the caller needs no
   * second channel to tell "the user cancelled" from "the pick
   * refused" (the alert renders the latter). A rejection that is not
   * an envelope records nothing (a wiring bug, the loadError
   * posture). The pick is the Locate flow's first contact, so it is a
   * flow start too: the previous attempt's envelope clears first (the
   * add flow's region rule).
   */
  async function pickProjectFolder(): Promise<string | null> {
    // A flow start (the add flow's region rule): the previous
    // attempt's error stops showing the moment the user asks again —
    // a cancelled pick leaves the region empty, not stale.
    writeError.value = null
    try {
      return await ipc.commands.dialogPickFolder()
    } catch (caught: unknown) {
      writeError.value = asAppErrorWire(caught)
      return null
    }
  }

  /**
   * `project_relink` (§7.10, T-110/D-208 — D-09's "Locate…"): re-points
   * the project with this id at the picked path. The gate order is the
   * backend's own (SYS-005, the SEC-003 session gate, the `.git` root
   * resolution, the DB-015 collision check) — the store is the relay,
   * it pre-validates nothing. A committed write reloads through
   * `projects_list` (the read is the truth): the fresh per-read
   * availability column re-derives the verdict over the new path, so
   * the D-09 DoD's "available again" lands through the reload, never
   * through a written verdict (D-208 point 7). A refusal answers the
   * envelope in the outcome AND records it into `writeError` (the
   * region alert); the DB-015 archived arm carries
   * `params.existing_project_id` — `project_restore`'s own input,
   * and the shell's region offer consumes it (T-464/D-419). Each
   * call is a flow start: the previous attempt's envelope clears
   * first.
   */
  async function relinkProject(projectId: string, path: string): Promise<WriteOutcome> {
    writeError.value = null
    try {
      await ipc.commands.projectRelink(projectId, path)
    } catch (caught: unknown) {
      writeError.value = asAppErrorWire(caught)
      return { ok: false, error: writeError.value }
    }
    await load()
    return { ok: true }
  }

  /**
   * `project_archive` (§7.10, T-108/D-194): archives the project with
   * this id. The UI-010 confirmation lives at the caller (the header
   * fragment's ask — the D-334 posture), this is the confirmed send.
   * The posture is `relinkProject`'s: the relay pre-validates nothing,
   * a committed write reloads (the archived row leaves the ACTIVE
   * read — the matrix's own list), a refusal records the envelope and
   * answers it quietly, and the previous attempt's envelope clears at
   * the start.
   */
  async function archiveProject(projectId: string): Promise<WriteOutcome> {
    writeError.value = null
    try {
      await ipc.commands.projectArchive(projectId)
    } catch (caught: unknown) {
      writeError.value = asAppErrorWire(caught)
      return { ok: false, error: writeError.value }
    }
    await load()
    return { ok: true }
  }

  /**
   * The include_archived read (§7.10, T-439/D-396 reading 1 — D-10's
   * assigned widening, DB-014): loads the archived rows through
   * `projects_list(true)` — one fetch per opening (the window is
   * mount-on-demand, T-149), the active rows of the same answer
   * ignored (the ACTIVE columns' truth is `load()`'s, never this
   * read's). Since T-470/D-422 the Diagnostics section triggers the
   * same read at ITS mount (the names snapshot's archived half — no
   * startup warmer exists for this list); overlapping triggers
   * collapse by the generation gate below. The failure posture is
   * `load`'s minus the event
   * machinery (no event family serves archived rows — both
   * subscriptions fold into the active columns only): the last good
   * list is kept, the §7.10 envelope recorded when the contract held,
   * the failed flag set whatever the rejection was. Overlapping reads
   * are generation-gated (the `load` lesson): only the newest read
   * installs, so a stale answer cannot bury a fresh one.
   */
  let archivedGeneration = 0

  async function loadArchived(): Promise<void> {
    const generation = ++archivedGeneration
    try {
      const entries = await ipc.commands.projectsList(true)
      if (generation !== archivedGeneration) return
      archived.value = toArchivedRows(entries)
      archivedError.value = null
      archivedFailed.value = false
    } catch (caught: unknown) {
      if (generation !== archivedGeneration) return
      archivedError.value = asAppErrorWire(caught)
      archivedFailed.value = true
      return
    } finally {
      if (generation === archivedGeneration) archivedLoaded.value = true
    }
  }

  /**
   * `project_restore` (§7.10, PRJ-013…018 — T-439/D-396 reading 2):
   * brings the archived project with this id back. The UI-010
   * confirmation lives at the caller (the archived window's
   * RestoreProjectDialog ask, D-282), this is the confirmed send. The
   * posture is `archiveProject`'s MINUS the `writeError` recording:
   * the action's only caller is the archived window, whose error
   * region is the refusal's surface (D-282/UI-011), and recording
   * into `writeError` would flash the same envelope in the matrix's
   * flows region behind the window stack and leave it there after the
   * stack closes (a matrix flow start clears it only on the next
   * ask). The outcome carries the envelope; the window renders it. A
   * committed restore RELOADS the ACTIVE columns through `load()`
   * first and drops the row from `archived` second — the order keeps
   * the focused row's button attached while the reload runs (the
   * window's focus hand-off needs the removal and the focus move in
   * one flush; a mid-read detach would drop the focus to the body for
   * the whole read, the round-1 P2-2), and the matrix regains the row
   * through the fresh read, never through an optimistic splice (the
   * read is the truth). The command converges (an already-active id
   * writes nothing), so a re-send is safe.
   */
  async function restoreProject(projectId: string): Promise<WriteOutcome> {
    try {
      await ipc.commands.projectRestore(projectId)
    } catch (caught: unknown) {
      return { ok: false, error: asAppErrorWire(caught) }
    }
    await load()
    archived.value = archived.value.filter((row) => row.id !== projectId)
    return { ok: true }
  }

  /**
   * `projects_reorder` (§7.10, T-080 — PRJ-019/020's "saved right
   * away"; T-179, D-366 reading 3): persists the new column order.
   * The complete active id list arrives ALREADY COMPOSED (the caller
   * derives it through ./reorder `reorderedActiveIds` — this relay
   * pre-composes nothing, the relay pre-validates nothing). The
   * posture is `archiveProject`'s: a committed write reloads through
   * `projects_list` (the order lands in the store through the fresh
   * read, never through an optimistic local splice — the read is the
   * truth), a refusal records the envelope into `writeError` for the
   * region alert and answers it quietly, and the previous attempt's
   * envelope clears at the start. The wire is idempotent (the
   * replayed-drag rule, src/bindings.ts:821-828), so a re-send
   * converges; the `E_SYNC_RUNNING` arm (SYS-005) records like any
   * refusal — the UI's re-send after the run ends is the user's next
   * ask.
   */
  async function reorderProjects(orderedIds: readonly string[]): Promise<WriteOutcome> {
    writeError.value = null
    try {
      await ipc.commands.projectsReorder([...orderedIds])
    } catch (caught: unknown) {
      writeError.value = asAppErrorWire(caught)
      return { ok: false, error: writeError.value }
    }
    await load()
    return { ok: true }
  }

  /**
   * Subscribes the store to the availability event through the given
   * seam. A second call replaces the previous subscription (the old
   * handle is stopped first — one listener at a time).
   */
  function watchAvailability(events: AvailabilityEvents): void {
    stopAvailabilityWatching()
    unlisten = events.onAvailabilityChange((payload) => applyAvailability(payload))
  }

  /** Stops the availability subscription (idempotent). */
  function stopAvailabilityWatching(): void {
    if (unlisten !== null) {
      unlisten()
      unlisten = null
    }
  }

  /** The file-changed subscription's unsubscribe handle; null while not watching. */
  let fileChangeUnlisten: (() => void) | null = null

  /**
   * Subscribes the store to the file-changed event through the given
   * seam, then RE-READS the columns (T-281/D-401 — D-144's round-1
   * P3-5): Tauri does not replay events emitted before the listener
   * registered, so a §5.7 verdict recorded after this store's last
   * load would keep its stale marking until some NEXT event — the
   * registration's own `load()` reconciles everything recorded before
   * its snapshot. The order inside is the wiring invariant made
   * local: the listener is live BEFORE the read starts (a diff
   * emitted during the registration read buffers and replays over the
   * installed snapshot — see `load`), and the unsubscribe guard is
   * held across the whole region, the `await` included (rule 7 —
   * `stopFileChangesWatching` releases it, idempotently). The promise
   * resolves with the fresh verdicts installed (`load`'s failure
   * posture: the envelope recorded, the last good list kept, the
   * subscription still live); a mapper throw propagates loudly with
   * the subscription already live (a contract bug is never disguised).
   * A second call replaces the previous subscription (the old handle
   * is stopped first — one listener at a time) and re-reads again;
   * overlapping reads collapse by the generation gate (`load`).
   */
  async function watchFileChanges(events: FileChangedEvents): Promise<void> {
    stopFileChangesWatching()
    fileChangeUnlisten = events.onFileChanged((payload) => applyFileChange(payload))
    await load()
  }

  /** Stops the file-changed subscription (idempotent). */
  function stopFileChangesWatching(): void {
    if (fileChangeUnlisten !== null) {
      fileChangeUnlisten()
      fileChangeUnlisten = null
    }
  }

  return {
    columns,
    loaded,
    loadError,
    loadFailed,
    writeError,
    archived,
    archivedLoaded,
    archivedError,
    archivedFailed,
    byId,
    load,
    loadArchived,
    applyAvailability,
    applyFileChange,
    pickProjectFolder,
    relinkProject,
    archiveProject,
    restoreProject,
    reorderProjects,
    watchAvailability,
    stopAvailabilityWatching,
    watchFileChanges,
    stopFileChangesWatching,
  }
})
