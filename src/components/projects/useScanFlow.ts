// The scan flow's state machine (T-158, PRJ-002/005, NFR-015, SYS-003,
// §8 S2): everything between the UI-012 "Scan folder" entry (the
// empty-state button — the spec names no other scan entry, reading 5)
// and the settled answer, driven through the ipc facade over the REAL
// wire contract (`scan_start`'s two outcome arms plus the `Err` arm;
// the mock layer answers the same arms in tests, with the cancel
// latch observable mid-scan).
//
// The window's state is ONE object (the 2026-11-26 review's M6
// ruling): `ScanWindowState` — the phase, the live progress triple and
// the three result groups — passed to ScanDialog as a prop; the
// dialog's payload carries the per-opening configuration only (root,
// rootPath, depth, exclusions). Progress arrives on `scan://progress`
// as ONE `ScanProgressEvent` object per tick and replaces the progress
// triple wholesale (the event is the wire's unit; no field-by-field
// merging — a tick that does not carry a field is not a tick).
//
// The events seam: `ipc.events` (the facade, T-417/D-373) serves both
// backends behind one `on(listener) → unsubscribe` contract. The flow
// takes the subscription as an optional `events` parameter (the
// T-153/T-155 idiom): the shell and the DEV showcase pass
// `ipc.events.scanProgress.on`, the tests pass the mock bus's
// accessor — the same shape, and in the mock runtime the facade IS
// the bus's function. The subscription lives exactly while a run is in
// flight — subscribed at run start, unsubscribed in the run's
// `finally` — so the listener cannot outlive the window and a fresh
// pass re-subscribes clean (reading 2).
//
// Closing the window means cancel (NFR-015): the flow watches the
// dialog's open flip — ANY close (the Cancel button's hide('cancel'),
// Esc, a programmatic hide) — and, while a run is in flight, sends
// `scan_cancel` fire-and-forget. The command is idempotent by
// contract (answers null, no error arm — the window-close race must
// not error in the loser branch); a rejection is a wiring bug and
// marks nothing (reading 4).
//
// Failure posture: a refused `scan_start` (the typed E_SYNC_RUNNING
// envelope first of all) closes the window and surfaces the §7.10
// envelope in the region (UI-011 — App.vue renders the flow's `error`
// beside the manual-add flow's); a rejection that is not an envelope
// is outside the wire contract (a wiring bug) and marks nothing (the
// store's quiet posture). A failed settings read refuses the start
// before the pick (reading 6): the window must not open onto guessed
// configuration.
//
// The commit step (T-159, PRJ-002's "Add selected"; §7.10
// `scan_commit`, T-077/D-179): the dialog stays presentational and
// emits `commit`; this flow sends `scan_commit` with EXACTLY the
// checked New rows' paths (the selection model — unchecked rows stay
// uncommitted). A settled answer IS the committed transaction (the
// wire doc: only failures are `Err`; the entries are per-repository
// facts): the window closes FIRST (the user's terminal act — the close
// frees the UI and lifts the §11.3 dialog gate), then the columns
// refresh through the projects store's own read (the T-157/D-285
// idiom — a failed refresh keeps the store's last-good posture, never
// this flow's error). The entries' per-repository presentation (the
// §6.9 write-access warnings, `probe_failed`) stays unpresented — the
// bindings doc's own line defers it to the UI-002 design; no project-
// settings tail runs (the add flow's S1 tail serves ONE added row; a
// commit adds N and the card asks none). A refusal splits by the
// envelope: a §7.10 envelope closes the window and surfaces in the
// region (the scan_start refusal's shape — the region is the
// outside-dialog surface), while a non-envelope rejection marks
// nothing AND leaves the window standing (the completed results stay
// honest — the user can retry; unlike `run()`'s refusal there is no
// dead walk leaving a lying scanning phase behind). An `archived`
// entry's id stays a fact too: the restore offer is the PRJ-013…018
// family's surface, not this card's.
//
// Re-entrancy: `start()`/`rescan()`/`commit()` while any flow activity
// is live is ignored — the settings read, the pick, a run and a commit
// all go through one guard (rule 7; the system folder dialog is not a
// BaseModal, so the §11.3 dialog gate does not cover the pick).
import { reactive, ref, watch, type Ref } from 'vue'
import { asAppErrorWire, ipc, type AppErrorWire } from '../../ipc'
import type { ScanProgressEventWire, ScanRunOutcomeWire } from '../../ipc/contract'
import { useProjectsStore } from '../../stores/projects/store'
import { useSettingsStore } from '../../stores/settings/store'
import type { Settings } from '../../stores/settings/types'
import { toScanResults } from './scan-mappers'
import type { ScanResultsView } from './scan-mappers'
import type { ScanPayload, ScanResult } from './ScanDialog.vue'
import { useDialog, type Dialog } from '../ui/useDialog'
import { fireAndForget } from '../../lib/fire-and-forget'

/**
 * The `scan://progress` subscription, as the flow consumes it — the
 * minimal shape both backends provide (the facade's `ipc.events`
 * accessor in production, the mock bus's in tests; D-373).
 * `onScanProgress` returns the unsubscribe handle.
 */
export type ScanProgressEvents = {
  readonly onScanProgress: (listener: (payload: ScanProgressEventWire) => void) => () => void
}

/**
 * The scan window's ONE state object (the M6 ruling, reading 1): the
 * phase, the live progress triple and the result groups. Owned by the
 * flow, rendered by ScanDialog; the wire folds into it, the dialog
 * never writes it.
 */
export type ScanWindowState = {
  /** 'scanning' from the run's first act until the answer lands. */
  phase: 'scanning' | 'completed'
  /** The live counter triple, as the newest progress event carried it. */
  progress: {
    checked: number
    found: number
    currentPath: string
  }
  /** The three groups, filled by a completed answer (empty until then). */
  results: ScanResultsView
}

/** The flow's surface: the entry, the region fact, the window, the state, the selection. */
export type ScanFlow = {
  /** The one entry the "Scan folder" controls call. */
  readonly start: () => void
  /** PRJ-002's fresh pass from the result view (the dialog's `again` emit). */
  readonly rescan: () => void
  /**
   * The last refusal's §7.10 envelope for the region alert, or null.
   * A non-envelope rejection marks nothing (a wiring bug, not a
   * presentable error).
   */
  readonly error: Ref<AppErrorWire | null>
  /** The scan window's dialog state (the T-149 contract). */
  readonly dialog: Dialog<ScanPayload, ScanResult>
  /** The ONE window state object (the M6 ruling). */
  readonly state: ScanWindowState
  /**
   * The checked New rows' paths, as the window's checkboxes hold them
   * (PRJ-006's checked-by-default folds in on completion; a fresh pass
   * empties it). The commit card consumes this — bind it through
   * `v-model:selection`.
   */
  readonly selection: Ref<readonly string[]>
  /**
   * A commit is in flight (round-1 P3-4): the busy fact the window
   * rests its action row announced with (T-507/D-447) and disables
   * its checkboxes with. True from the belts' pass to the fold's
   * settlement (success or refusal), false otherwise.
   */
  readonly committing: Ref<boolean>
  /**
   * PRJ-002's "Add selected" (the commit card): sends `scan_commit`
   * with exactly the checked rows, closes the window on the settled
   * answer and refreshes the columns. Inert with nothing checked or
   * the window closed (the belts behind the disabled button), and
   * ignored while any flow activity is live (the guard).
   */
  readonly commit: () => void
}

/**
 * Creates the flow. Call inside a component setup (it installs the
 * close watcher and reads the settings and projects stores); the
 * watcher dies with the component's scope. `events` is the
 * `scan://progress` seam — absent, the window still runs and settles
 * (the answer's terminal counters carry the same facts) but nothing
 * streams live (the shell passes the facade's accessor, D-373).
 */
export function useScanFlow(options: { events?: ScanProgressEvents } = {}): ScanFlow {
  const settings = useSettingsStore()
  const projects = useProjectsStore()

  const error = ref<AppErrorWire | null>(null)
  const dialog = useDialog<ScanPayload, ScanResult>()

  /** The ONE window state object (the M6 ruling), at its rest shape. */
  const state = reactive<ScanWindowState>({
    phase: 'scanning',
    progress: { checked: 0, found: 0, currentPath: '' },
    results: { newRows: [], knownRows: [], skippedRows: [] },
  })

  /** The checked New rows (PRJ-006), as the window's checkboxes hold them. */
  const selection = ref<readonly string[]>([])

  /**
   * A commit is in flight (round-1 P3-4): the window's action row
   * rests ANNOUNCED while the sent copy is being committed (T-507/
   * D-447 — the buttons keep focusability, the handlers' own guards
   * drop the second click) and the checkboxes keep their native
   * disable (the recorded deviation) — the selection the user sees
   * must not drift from the frozen copy `scan_commit` received, and
   * a second click gets an honestly refused send instead of a
   * silently swallowed one.
   */
  const committing = ref(false)

  /**
   * The flow-activity guard (rule 7): EVERY async step the flow runs —
   * the settings read, the pick, a run, a re-run — goes through
   * `guarded`, so a second entry is ignored while ANY of them is live.
   * The pick needs the guard most: the system folder dialog is NOT a
   * BaseModal, so the §11.3 dialog gate does not cover it.
   */
  let inFlight = false
  async function guarded(step: () => Promise<void>): Promise<void> {
    if (inFlight) return
    inFlight = true
    try {
      await step()
    } finally {
      inFlight = false
    }
  }

  /** Whether a `scan_start` call is in flight — the close watcher's
   * cancel condition (the guard's flag covers the pick too, so the run
   * carries its own liveness mark). */
  let runLive = false
  /** The live run's unsubscribe handle; null while nothing streams. */
  let unlistenProgress: (() => void) | null = null

  /** Resets the window state to the scanning phase (a run's first act;
   * the demo's startScan shape: counters at zero, the path at the root). */
  function resetState(root: string): void {
    state.phase = 'scanning'
    state.progress.checked = 0
    state.progress.found = 0
    state.progress.currentPath = root
    state.results = { newRows: [], knownRows: [], skippedRows: [] }
    selection.value = []
  }

  /** One progress tick: the event object replaces the triple wholesale. */
  function foldProgress(payload: ScanProgressEventWire): void {
    state.progress.checked = payload.checked
    state.progress.found = payload.found
    state.progress.currentPath = payload.current_path
  }

  /**
   * One `scan_start` run against the given root: resets the window,
   * subscribes the progress seam, starts the walk, folds the answer.
   * The window is already open; the caller resolved the configuration.
   */
  async function run(root: string): Promise<void> {
    resetState(root)
    runLive = true
    try {
      if (options.events) unlistenProgress = options.events.onScanProgress(foldProgress)
      let answer: ScanRunOutcomeWire
      try {
        answer = await ipc.commands.scanStart(root)
      } catch (caught: unknown) {
        // The walk never lived (or the refusal ended it before any
        // cancel could matter): drop the liveness mark FIRST, so the
        // close below does not send a pointless `scan_cancel`. The
        // envelope surfaces in the region; a non-envelope rejection
        // marks nothing (the wiring-bug posture).
        runLive = false
        error.value = asAppErrorWire(caught)
        if (dialog.open) dialog.hide('close')
        return
      }
      if (answer.outcome === 'cancelled') {
        // Nothing was saved anywhere (the wire's structural pin): the
        // window is already closed in every wired path — the close IS
        // what sent the cancel. A still-open window here is the
        // defensive belt: close it quietly.
        runLive = false
        if (dialog.open) dialog.hide('close')
        return
      }
      // The completed answer folds only while the window still stands
      // (reading 4's guarantee): the close may have won the race —
      // SYS-003's cancel is the harmless no-op past the walk's point
      // of no return, so a COMPLETED answer can land after the user
      // abandoned the pass. Nothing folds, nothing stays: the
      // selection (the commit card's input) must not re-populate for
      // a scan the user cancelled.
      if (!dialog.open) return
      // Fold the groups, land the phase, check every New row
      // (PRJ-006). The terminal counters ride the ANSWER — the same
      // facts the progress event carried, at their final values (the
      // wire docs pin the agreement), so a lagging last tick cannot
      // leave the window short of the walk's end. The current path
      // keeps the walk's own last position (the answer carries none).
      state.results = toScanResults(answer)
      state.progress.checked = answer.checked
      state.progress.found = answer.found
      state.phase = 'completed'
      selection.value = state.results.newRows.map((row) => row.path)
    } finally {
      runLive = false
      // The subscription dies with the run (reading 2): a settled or
      // refused walk streams nothing further, and the next run
      // re-subscribes fresh.
      unlistenProgress?.()
      unlistenProgress = null
    }
  }

  /** Resolves the ACTIVE configuration for a pass (reading 6): the
   * fresh read must have SETTLED — `values` non-null AND the read not
   * failed. The second clause is the live one after any successful
   * load: the store keeps its last-good values on a failed read (its
   * own posture), so `values === null` alone would let every pass
   * after the first run on a config the frontend can no longer vouch
   * for, silently breaking reading 6's current-table claim. Returns
   * the settled typed values, or null when refused (the caller
   * surfaces `settings.loadError` — the envelope when the contract
   * held, null otherwise, the quiet wiring-bug posture). */
  async function resolveSettings(): Promise<Settings | null> {
    await settings.load()
    if (settings.values === null || settings.loadFailed) return null
    return settings.values
  }

  async function start(): Promise<void> {
    await guarded(async () => {
      // A new start starts from a clean region: the previous attempt's
      // error stops showing the moment the user asks again.
      error.value = null
      const values = await resolveSettings()
      if (values === null) {
        // The store fabricates no defaults; its envelope (when the
        // contract held) surfaces in the region.
        error.value = settings.loadError
        return
      }
      let picked: string | null
      try {
        picked = await ipc.commands.dialogPickFolder()
      } catch (caught: unknown) {
        // The pick is a Result command too (§7.10): the canonicalize
        // race and the encoding gate refuse with their own codes —
        // the same region surface the manual-add flow uses (the
        // useAddProjectFlow posture, mirrored).
        error.value = asAppErrorWire(caught)
        return
      }
      // The real dialog's cancel answers null (the mock never does —
      // its documented limit): nothing was picked, nothing to scan.
      if (picked === null) return
      // The display form is the picked path itself (reading 7): the
      // picker returns absolutes and the wire serves no home prefix to
      // abbreviate with; title and tooltip read their own fields.
      dialog.show({
        root: picked,
        rootPath: picked,
        maxDepth: values.scan.maxDepth,
        excludeNames: values.scan.excludeNames,
      })
      await run(picked)
    })
  }

  /** PRJ-002's fresh pass: the same root, the window stays open. The
   * configuration is read FRESH for the new pass (reading 6 applies
   * per pass — the backend re-snapshots the settings on every
   * scan_start, and the demo's startScan re-read them so an edited
   * depth shows on the next pass): the payload refreshes through
   * show() — the same window, the new opening's data. The guard
   * ignores a re-entry while a run is live (the button hides in the
   * scanning phase anyway — the belt for a double-click race). */
  async function rescan(): Promise<void> {
    await guarded(async () => {
      const current = dialog.payload
      if (current === null) return
      error.value = null
      const values = await resolveSettings()
      // The read is an await: the user may have closed the window
      // during it — the close won (nothing was live, so no cancel was
      // due, and none was sent). Re-opening from here would resurrect
      // a window the user abandoned and start a scan behind their
      // back: the re-pass dies with the close.
      if (!dialog.open) return
      if (values === null) {
        // The re-pass cannot run on a configuration the store cannot
        // vouch for (reading 6): refused the start path's way — the
        // window closes, the envelope reaches the region (the
        // outside-dialog surface; no error renders inside this window
        // today).
        error.value = settings.loadError
        if (dialog.open) dialog.hide('close')
        return
      }
      dialog.show({
        root: current.root,
        rootPath: current.rootPath,
        maxDepth: values.scan.maxDepth,
        excludeNames: values.scan.excludeNames,
      })
      await run(current.rootPath)
    })
  }

  /** Re-reads the columns through the store's own read (the T-153 seam;
   * the useAddProjectFlow idiom). A failed read keeps the store's
   * last-good posture — the flow's error stays out of it. */
  async function refreshColumns(): Promise<void> {
    await projects.load()
  }

  /**
   * PRJ-002's "Add selected" (the commit card): `scan_commit` with
   * EXACTLY the checked rows — the selection model is the truth the
   * checkboxes wrote through, and the unchecked rows stay
   * uncommitted. The step rides the same guard (rule 7), with the two
   * belts behind the UI: no commit without the window (its button is
   * `v-if`'d away with it) and none with nothing checked (the button
   * is disabled then) — a queued second click or a stray call lands
   * on the belts, not on the wire.
   */
  async function commit(): Promise<void> {
    await guarded(async () => {
      if (!dialog.open) return
      if (selection.value.length === 0) return
      committing.value = true
      try {
        try {
          await ipc.commands.scanCommit([...selection.value])
        } catch (caught: unknown) {
          // The refusal splits by the envelope (the module header's
          // commit posture): a §7.10 envelope closes the window and
          // surfaces in the region — the region is the outside-dialog
          // surface, and the user's terminal view must not swallow the
          // refusal. A non-envelope rejection is a wiring bug: it marks
          // nothing and leaves the window standing — the completed
          // results stay honest and the user can retry (unlike run()'s
          // refusal, no dead walk lies behind the window here).
          const envelope = asAppErrorWire(caught)
          if (envelope !== null) {
            error.value = envelope
            if (dialog.open) dialog.hide('close')
          }
          return
        }
        // The settled answer IS the committed transaction (the wire
        // doc: only failures are `Err`; the entries are the
        // per-repository facts, unpresented by recorded reading — the
        // bindings doc defers their UI to UI-002). The window closes
        // FIRST — the user's terminal act; the close frees the UI and
        // lifts the §11.3 dialog gate — then the columns refresh
        // through the store's own read.
        dialog.hide('close')
        await refreshColumns()
      } finally {
        committing.value = false
      }
    })
  }

  // Closing the window means cancel (NFR-015, reading 4): ANY close
  // (the Cancel button's hide('cancel'), Esc, a programmatic hide)
  // latches the live walk. Fire-and-forget: the cancelled answer
  // arrives through the run's own `scanStart` promise; the command's
  // contract is the idempotent no-op with no error arm, so a rejection
  // is a wiring bug and marks nothing.
  watch(
    () => dialog.open,
    (open) => {
      if (open) return
      if (!runLive) return
      // Merged into the fire-and-forget seam (D-435): the old silent
      // swallow diverged from every other catch posture; a rejection
      // stays a wiring bug that marks nothing in the UI, and is now
      // console-logged at the one seam instead of vanishing.
      fireAndForget(ipc.commands.scanCancel())
    },
  )

  return {
    // The flow's entries keep the fire-and-forget posture, through the
    // seam (D-435): start/rescan can reject on the settings read (the
    // mapper-throw posture), commit on the columns read — a rejection
    // is console-logged at the one seam, never an unhandled rejection.
    start: () => fireAndForget(start()),
    rescan: () => fireAndForget(rescan()),
    commit: () => fireAndForget(commit()),
    error,
    dialog,
    state,
    selection,
    committing,
  }
}
