// The projects store (T-153): the projects state and the Projects-
// section command calls — `projects_list` and the `state://project-
// availability` (§7.10, D-09/D-112) and `state://file-changed` (§5.7,
// SYS-008, T-102/D-137) subscriptions.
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
// The events seam: `src/ipc` serves commands only today — one
// `ipc.events` serving both backends is the facade task's recorded line
// (the D-112 follow-up). The store therefore takes each subscription as
// a parameter (`watchAvailability`, `watchFileChanges`): the app passes
// the real-backend seam once the facade lands it, and the tests pass
// the mock bus's accessors (`mockEvents.stateProjectAvailability`,
// `mockEvents.stateFileChanged`) — the same payload types either way.
// The wiring order the facade card must keep: SUBSCRIBE BEFORE THE
// FIRST LOAD — neither event family re-emits on unchanged (D-112;
// D-298's diff contract), so a diff landing between the read's
// snapshot and the subscription would be lost, not replayed. The
// buffering below covers only the window AFTER `watchX` and while a
// read is in flight. The store itself imports no bindings and no mock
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
// wire's default read — ALG-001's order): the matrix's need. The
// `include_archived` widening belongs to the "Archived projects"
// screen's card (D-10); the store extends then, not now.

import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { ipc } from '../../ipc'
import type { AppErrorWire } from '../../ipc'
import type {
  FileChangedEventWire,
  ProjectAvailabilityEventWire,
  ProjectColumnEntryWire,
} from '../../ipc/contract'
import { applyAvailabilityChange, applyProjectFileChange, toProjectList } from './mappers'
import type { ProjectColumn } from './types'

/**
 * The `state://project-availability` subscription, as the store
 * consumes it — the minimal shape both backends can provide (the mock
 * bus's accessor today, the facade's `ipc.events` line tomorrow).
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
 * Is this rejection the §7.10 envelope the contract promises? The
 * discriminative fields all must hold — an envelope without its params
 * record is not one either (a future AppErrorAlert consumer would
 * render `params` as undefined).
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

/** The projects store: call `useProjectsStore()` inside a Pinia scope. */
export const useProjectsStore = defineStore('projects', () => {
  /** The active columns, in wire order (`sort_order`, ALG-001). */
  const columns = ref<readonly ProjectColumn[]>([])
  /** A load() call has settled (successfully or not). */
  const loaded = ref(false)
  /** The failed read's §7.10 envelope, when the contract held. */
  const loadError = ref<AppErrorWire | null>(null)
  /** A read failed — set even when the rejection was not an envelope. */
  const loadFailed = ref(false)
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
   * the generation-gated case: a read is superseded by any later start,
   * only the newest generation drains the buffers and drops `loading`,
   * so a diff is never folded into a superseded snapshot for the newer
   * install to bury. A mapper throw is a contract bug: it propagates
   * loudly, never disguised as a read failure.
   */
  async function load(): Promise<void> {
    loading = true
    const generation = ++loadGeneration
    try {
      let entries: ProjectColumnEntryWire[]
      try {
        entries = await ipc.commands.projectsList(null)
      } catch (caught: unknown) {
        loadError.value = asAppErrorWire(caught)
        loadFailed.value = true
        return
      }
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
   * seam. A second call replaces the previous subscription (the old
   * handle is stopped first — one listener at a time).
   */
  function watchFileChanges(events: FileChangedEvents): void {
    stopFileChangesWatching()
    fileChangeUnlisten = events.onFileChanged((payload) => applyFileChange(payload))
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
    byId,
    load,
    applyAvailability,
    applyFileChange,
    watchAvailability,
    stopAvailabilityWatching,
    watchFileChanges,
    stopFileChangesWatching,
  }
})
