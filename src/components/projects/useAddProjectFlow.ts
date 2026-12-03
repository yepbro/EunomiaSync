// The manual-add flow's state machine (T-157, PRJ-001/003/004, DB-015,
// S1, D-08): everything between one of the "Add project" entries (the
// toolbar button, the UI-012 empty-state button, the §11.3
// Ctrl/Cmd+Shift+N shortcut — the entries' wiring is App.vue's) and
// the settled answer, driven through the ipc facade over the REAL wire
// contract (bindings.ts `projectAddManual`'s four typed outcomes plus
// the `Err` arm; the mock layer answers the same arms in tests).
//
// The arms (the wire outcome → the UI answer, recorded in DECISIONS.md):
//
// - `"added"` — the columns refresh through the projects store's own
//   read (`load()` — the T-153 dependency; a failed refresh stays the
//   store's last-good posture, never this flow's error), the §6.9
//   write-access verdict shows as the region warning (D-094 class;
//   `null` — writable OR unprovable, D-090 — shows nothing), and the
//   S1 tail calls the `openSettings` seam with the wire facts. The
//   seam is OPTIONAL by type and LANDED since T-160: App.vue passes
//   the opener, which maps the wire answer onto the settings payload
//   (./settings-facts — the D-285 readings) and opens the
//   app-registry window. Without a passed opener the flow still
//   completes without it (the tests drive both halves).
// - `"repo_root_offered"` — PRJ-003/D-08's offer dialog (the shared
//   ConfirmDialog renderer). Confirming re-sends the SAME picked path
//   with `accept_repo_root: true` (never the app-derived root — the
//   wire contract's D-100 rule) back into `attempt`, so the answer's
//   other arms stay reachable on the retry; cancelling ends the flow
//   with nothing written (the command's own guarantee).
// - `"duplicate_active"` — the spec's "a message is shown": the
//   shared renderer as a message window (OK / Close — two dismissals
//   of the same fact; recorded reading). Nothing follows.
// - `"archived_duplicate"` — DB-015's restore offer through the
//   LANDED RestoreProjectDialog (the T-166 idiom, exactly its payload:
//   the project name). Only the confirmed 'restore' sends
//   `project_restore(existing.id)` and refreshes the columns; a
//   refused restore shows the §7.10 envelope in the region (the offer
//   dialog is already closed — the region is the outside-dialog
//   surface, App.vue's point-3 note).
// - rejection — the §7.10 envelope (`E_NOT_A_REPO` first of all) shows
//   in the ONE region-level AppErrorAlert; a rejection that is not the
//   envelope is a wiring bug and marks nothing (the store's quiet
//   posture, the guard lifted into the facade per the D-282 follow-up:
//   this flow is its fourth caller).
//
// Re-entrancy: `start()` while any flow activity is live is ignored —
// the pick, an add attempt, and the offer-resolution tails (the
// flagged retry, the restore) all run under one guard. The §11.3
// dialog gate does not cover the pick (the system folder dialog is
// not a BaseModal) and stops covering the window once an offer dialog
// closes, so the guard is this composable's own (the App.vue keydown
// handler applies the dialog gate on top).
//
// The dialogs are the flow owner's locals (the T-149 owner rule: the
// owner is the component that opens them — App.vue, which renders
// this composable's dialog states; none of them is an app-registry
// kind). Their result reaction rides `watch` on each state's `open`
// flip — `hide()` keeps the result readable after the close, the
// useDialog contract.
import { ref, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { asAppErrorWire, ipc, type AppErrorWire } from '../../ipc'
import { fireAndForget } from '../../lib/fire-and-forget'
import type { AddedProjectWire, ProjectAddResultWire } from '../../ipc/contract'
import { useProjectsStore } from '../../stores/projects/store'
import type { ConfirmPayload, ConfirmResult } from '../ui/ConfirmDialog.vue'
import { useDialog, type Dialog } from '../ui/useDialog'
import type { RestoreProjectPayload, RestoreProjectResult } from './RestoreProjectDialog.vue'

/** The S1 tail's seam (see the module header): the opener landed with T-160. */
export type AddProjectFlowOptions = {
  /** Called once after a successful add, with the created row's wire facts. */
  readonly openSettings?: (added: AddedProjectWire) => void
}

/** The flow's surface: the start entry, the two region facts, the three windows. */
export type AddProjectFlow = {
  /** The one entry all three "Add project" controls call. */
  readonly start: () => void
  /**
   * The last refusal's §7.10 envelope for the region alert, or null.
   * A non-envelope rejection marks nothing (a wiring bug, not a
   * presentable error).
   */
  readonly error: Ref<AppErrorWire | null>
  /**
   * The added project's write-access warning, as the finished catalog
   * string (the D-094 class rendered with the project's name), or null
   * when the folder is writable, the probe could not answer (D-090),
   * or no add has happened since the last start.
   */
  readonly warning: Ref<string | null>
  /** PRJ-003's repository-root offer (the shared renderer's contract). */
  readonly rootOffer: Dialog<ConfirmPayload, ConfirmResult>
  /** The duplicate-active message (the shared renderer's contract). */
  readonly duplicateNotice: Dialog<ConfirmPayload, ConfirmResult>
  /** DB-015's restore offer (the landed RestoreProjectDialog contract). */
  readonly restoreOffer: Dialog<RestoreProjectPayload, RestoreProjectResult>
}

/**
 * Creates the flow. Call inside a component setup (it installs result
 * watchers and reads the i18n catalog and the projects store); the
 * watchers die with the component's scope.
 */
export function useAddProjectFlow(options: AddProjectFlowOptions = {}): AddProjectFlow {
  const { t } = useI18n()
  const store = useProjectsStore()

  const error = ref<AppErrorWire | null>(null)
  const warning = ref<string | null>(null)
  /**
   * The flow-activity guard (rule 7: the guard protects its whole
   * region): EVERY async step the flow runs — the pick, an add
   * attempt, the offer-resolution tails (the flagged retry, the
   * restore) — goes through `guarded`, so a second start is ignored
   * while ANY of them is live. The pick needs the guard most: the
   * system folder dialog is NOT a BaseModal, so the §11.3 dialog gate
   * does not cover it — and after an offer dialog closes (the gate
   * opens again) its resolution tail may still be running.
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

  const rootOffer = useDialog<ConfirmPayload, ConfirmResult>()
  const duplicateNotice = useDialog<ConfirmPayload, ConfirmResult>()
  const restoreOffer = useDialog<RestoreProjectPayload, RestoreProjectResult>()

  // The pending facts an open offer resolves with (one offer at a time;
  // cleared as soon as its answer is consumed).
  let offeredPick: string | null = null
  let offeredRestoreId: string | null = null

  /** Re-reads the columns through the store's own read (the T-153 seam). */
  async function refreshColumns(): Promise<void> {
    await store.load()
  }

  /**
   * One `project_add_manual` attempt with its answer arms. The empty
   * payload arms (a null row/existing/root on an outcome that carries
   * one) are backend contract breaches like an unknown outcome: the
   * closed outcome vocabulary is the backend's own documented
   * contract (bindings.ts's ProjectAddResult docs), while the
   * generated TS types leave all of them legal — `outcome` travels as
   * a plain string, the arms as nullable fields — so the guards STAY:
   * they end the flow silently here, where acting would crash the
   * shell, and the tests drive every real arm.
   */
  async function attempt(path: string, acceptRepoRoot: boolean | null): Promise<void> {
    let answer: ProjectAddResultWire
    try {
      answer = await ipc.commands.projectAddManual(path, acceptRepoRoot)
    } catch (caught: unknown) {
      error.value = asAppErrorWire(caught)
      return
    }
    switch (answer.outcome) {
      case 'added': {
        const added = answer.project
        if (added === null) return
        await refreshColumns()
        // §6.9's warning: the class arrives or nothing shows (null
        // covers writable AND could-not-check, D-090 — the sync
        // preflight re-checks before any write either way).
        warning.value = added.write_access_warning === null ? null : warningText(added)
        options.openSettings?.(added)
        return
      }
      case 'repo_root_offered': {
        const root = answer.offered_root
        if (root === null) return
        offeredPick = path
        rootOffer.show({
          title: t('projects.add.rootOffer.title'),
          message: t('projects.add.rootOffer.text', { picked: path, root }),
          confirmLabel: t('projects.add.rootOffer.confirm'),
          cancelLabel: t('projects.add.rootOffer.cancel'),
          tone: 'primary',
        })
        return
      }
      case 'duplicate_active': {
        const existing = answer.existing
        if (existing === null) return
        duplicateNotice.show({
          title: t('projects.add.duplicate.title'),
          message: t('projects.add.duplicate.text', { name: existing.name, path: existing.path }),
          confirmLabel: t('projects.add.duplicate.ok'),
          cancelLabel: t('projects.add.duplicate.close'),
          tone: 'primary',
        })
        return
      }
      case 'archived_duplicate': {
        const existing = answer.existing
        if (existing === null) return
        offeredRestoreId = existing.id
        restoreOffer.show({ projectName: existing.name })
        return
      }
      default:
        // The four-outcome vocabulary is the wire contract (bindings.ts
        // ProjectAddResult): anything else is a contract drift, and a
        // silent no-op would hide it — the store's mapper-throw posture.
        // Class-only message: the raw wire text never interpolates
        // (rule 8, D-452).
        throw new Error('project_add_manual answered an unknown outcome')
    }
  }

  /** The D-094 class → the finished catalog string (the banner's text). */
  function warningText(added: AddedProjectWire): string {
    const name = added.name
    switch (added.write_access_warning) {
      case 'folder_not_writable':
        return t('projects.add.warning.folder_not_writable', { name })
      case 'file_read_only':
        return t('projects.add.warning.file_read_only', { name })
      default:
        // The class vocabulary is D-094's closed pair; an unknown
        // member still warns (the fact is real), in the generic words.
        return t('projects.add.warning.fallback', { name })
    }
  }

  /** Runs the confirmed restore (PRJ-013…018); a refusal hits the region. */
  async function runRestore(id: string): Promise<void> {
    try {
      await ipc.commands.projectRestore(id)
    } catch (caught: unknown) {
      error.value = asAppErrorWire(caught)
      return
    }
    await refreshColumns()
  }

  async function run(): Promise<void> {
    await guarded(async () => {
      // A new run starts from a clean region: the previous attempt's
      // error/warning stops showing the moment the user asks again.
      error.value = null
      warning.value = null
      let picked: string | null
      try {
        picked = await ipc.commands.dialogPickFolder()
      } catch (caught: unknown) {
        // The pick is a Result command too (§7.10): the canonicalize
        // race answers E_PROJECT_UNAVAILABLE, the encoding gate its
        // own code — the user picked a folder the backend could not
        // resolve, and that refusal is a region error like any other
        // (UI-011). A non-envelope rejection marks nothing.
        error.value = asAppErrorWire(caught)
        return
      }
      // The real dialog's cancel answers null (the mock never does —
      // its documented limit): nothing was picked, nothing to ask.
      if (picked === null) return
      await attempt(picked, null)
    })
  }

  // The offers' results (T-149 point 5): each watcher fires on the
  // close flip and reads the kept result once. Confirming the root
  // offer re-enters attempt() with the SAME picked path and the flag —
  // the retry's own answer goes through the same arms. Both tails run
  // under the guard: the dialog is closed by then (the §11.3 gate no
  // longer covers the window), so the flow's own guard is what keeps a
  // concurrent start out while the tail is live.
  watch(
    () => rootOffer.open,
    (open) => {
      if (open) return
      const confirmed = rootOffer.result === 'confirm'
      const picked = offeredPick
      offeredPick = null
      if (confirmed && picked !== null) fireAndForget(guarded(() => attempt(picked, true)))
    },
  )

  // The duplicate message: any dismissal ends the flow (nothing was
  // written, nothing follows — the result is deliberately unread).

  // The restore offer: only the confirmed 'restore' sends the command.
  watch(
    () => restoreOffer.open,
    (open) => {
      if (open) return
      const confirmed = restoreOffer.result === 'restore'
      const id = offeredRestoreId
      offeredRestoreId = null
      if (confirmed && id !== null) fireAndForget(guarded(() => runRestore(id)))
    },
  )

  return {
    start: () => fireAndForget(run()),
    error,
    warning,
    rootOffer,
    duplicateNotice,
    restoreOffer,
  }
}
