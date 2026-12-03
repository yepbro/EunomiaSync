<script setup lang="ts">
// The main-window shell (T-363, UI-001/MAIN-010/MAIN-025; the matrix
// body since T-364): the toolbar, the matrix frame and the sync panel,
// laid out as the mock-up's `.app` column — toolbar and syncbar
// `flex: none`, the matrix region scrolling between them, so the sync
// panel is visible at every window size (MAIN-025; T-148's absorbed
// criterion).
//
// The shell is CONDITIONAL since T-219: the §10 startup refusals
// replace the whole column with their screens. THREE refusals, three
// disjoint probe verdicts: the recovery envelope (the E_DB_CORRUPT
// corrupt startup, T-219) mounts the interactive recovery screen; the
// other two (T-220 — the E_DB_TOO_NEW too-new gate and the UPD-004
// migration failure) mount the startup message screens, the spec's
// own "shows a message" posture. The startup probe is the projects
// store's landed load() — its refusal naming one of the three
// recorded envelopes (the facade predicates) is the mode's verdict;
// the recovery screen's `recovered` emit re-probes and a healthy
// probe brings the shell back (D-330 readings 1-2 and 6; D-332's
// readings).
//
// No bulk IPC here: the skeleton phase's seed story is over for the
// matrix body — SINCE T-444 (D-403) the live window's first column
// feeds from the library store (the mapped served rows through
// src/components/matrix/served-tree.ts), and SINCE T-511 the project
// COLUMNS feed from the projects store too (the served `ProjectColumn`s
// through the shell's own computed). The DEV seed reaches the app ONLY
// as the gallery's fixtures and the specs' data model — no seed import
// remains in this file (the build's dist/ grep is the standing
// proof); the CELLS' real-data wiring stays the cell family's
// (the honest none-composition). The ONE landed command read is `app_info` on
// mount (T-168, extended by T-219 and T-221): one answer, three facts
// — the NFR-023 root warning's `running_as_root`, the recovery
// screen's and notice's `data_dir`, and the §5.5 fresh-database flag
// `db_created_fresh`. The backend owns the platform gate (the flag is
// false off Linux, D-266 reading 1) and the fresh-database fact (it
// degrades to false without a running database), so the shell renders
// both strips purely on the flags.
//
// All user-visible strings come from the i18n catalog (UI-020); the
// shell's copy lives in src/locales/en/shell.json and the matrix's in
// src/locales/en/matrix.json (the temporary per-feature split, D-207
// ruling 3). The UI-021 theme bridge stays: useOsTheme() wires the OS
// light/dark setting to <html data-theme>.
//
// The app-level dialog owner (T-149 point 2) lives here: created once,
// provided to every descendant through the typed appDialogsKey, and
// rendered below — only the open windows mount (point 4). Window-level
// error presentation note (point 3's second half): errors of the
// main-window REGIONS (UI-011 — e.g. the E_NOT_A_REPO project-add
// failure) belong to ONE AppErrorAlert at THIS level, outside the
// dialog stack — with a modal open everything outside it is inert, so
// a dialog's own error renders through BaseModal's `error` prop
// instead. The region-level alert lands with T-157's wiring: it is
// the manual-add flow's refusal surface.
//
// The manual-add flow (T-157, PRJ-001/003/004, S1): this component is
// the flow OWNER — all three "Add project" entries (the toolbar
// button, the empty-state button, the §11.3 Ctrl/Cmd+Shift+N
// shortcut) trigger the one composable (useAddProjectFlow: the pick,
// the add command, the four answer arms, the offers), whose dialogs
// (the shared ConfirmDialog renderer twice, the landed
// RestoreProjectDialog) and region facts (the error alert above, the
// write-access warning) render here. The S1 tail — "Project settings
// opens" — is the composable's `openSettings` seam, landed by T-160:
// the added row's wire facts map onto the settings payload through
// ./projects/settings-facts (the stored DB-040 member as the color;
// the empty description and the never-synced stamp are the wire's own
// facts — D-285's payload honesty), and the app-registry window opens
// over the flow's offer windows (the §11.3 gate covers the stack).
//
// The shortcuts (§11.3): the systematic layer (useShortcuts, T-151)
// owns the window-level dispatch — the combo table, the strict
// platform normalization (Ctrl everywhere, Cmd on macOS) and the
// single D-260 gate (useAnyDialogOpen, read inside the layer) — and
// this component is the OWNER passing the seams. The landed rows:
// Add project (Ctrl/Cmd+Shift+N — T-157's flow; T-157's own direct
// keydown handler was absorbed into the layer per D-285's boundary
// record), Search (Ctrl/Cmd+F — the toolbar's real input focused;
// the filtering behavior is T-180's), Help (F1 — T-214, the window
// below; the row is ungated: it opens on top of an open dialog, the
// spec's own sentence), New instruction (Ctrl/Cmd+N — T-185, the
// create window below; the row is gated like every library row), and
// Run sync (Ctrl/Cmd+Shift+Enter — T-199: the sync panel's exposed
// `run()`, the same entry its button uses, so the shortcut and the
// button share one error surface). Settings landed (T-206, D-317 —
// the window below, the ungated Ctrl/Cmd+, row). Esc is no row of
// the table: BaseModal's owned Esc flow (D-260) is the "Close
// window" row's implementation.
//
// The scan flow (T-158, PRJ-002/005, NFR-015, S2): this component is
// the flow OWNER — the UI-012 empty state's "Scan folder" button (the
// spec's one scan entry) starts it through the MatrixFrame emit, the
// window renders below (the flow's dialog state), the window's
// "Add selected" emit drives the flow's scan_commit step (T-159 —
// the commit closes the window and refreshes the columns through the
// store), and the flow's refusal envelope joins the manual-add flow's
// in the one region alert (the outside-dialog surface, the point-3
// note). The `scan://progress` seam rides the facade (`ipc.events`,
// T-417/D-373): the shell passes the accessor in, and the flow's
// run-scoped subscription (D-295 reading 2) folds every tick — the
// window's counters move live, not only on the answer's terminal
// values.
import {
  computed,
  defineAsyncComponent,
  onMounted,
  onUnmounted,
  provide,
  ref,
  useTemplateRef,
  watch,
} from 'vue'
import { useI18n } from 'vue-i18n'
import { useOsTheme } from './assets/theme'
import {
  events,
  ipc,
  isDbTooNewEnvelope,
  isMigrationFailureEnvelope,
  isRecoveryModeEnvelope,
  type AppErrorWire,
} from './ipc'
import AppToolbar from './components/shell/AppToolbar.vue'
import MatrixFrame from './components/shell/MatrixFrame.vue'
import { resolveMatrixRegionError, type MatrixRegionError } from './components/matrix/region-error'
import RootWarningBanner from './components/shell/RootWarningBanner.vue'
import FreshDbNotice from './components/shell/FreshDbNotice.vue'
import SyncPanel from './components/shell/SyncPanel.vue'
import RecoveryScreen from './components/recovery/RecoveryScreen.vue'
import StartupErrorScreen from './components/startup/StartupErrorScreen.vue'
import AppErrorAlert from './components/AppErrorAlert.vue'
import ConfirmDialog from './components/ui/ConfirmDialog.vue'
import RestoreProjectDialog from './components/projects/RestoreProjectDialog.vue'
import type {
  RestoreProjectPayload,
  RestoreProjectResult,
} from './components/projects/RestoreProjectDialog.vue'
import ScanDialog from './components/projects/ScanDialog.vue'
import ActivityDialog from './components/activity/ActivityDialog.vue'
import type { ActivityDialogResult } from './components/activity/ActivityDialog.vue'
import HelpDialog from './components/help/HelpDialog.vue'
import type { HelpResult } from './components/help/HelpDialog.vue'
import CreateInstructionDialog from './components/library/CreateInstructionDialog.vue'
import type { CreateInstructionResult } from './components/library/CreateInstructionDialog.vue'
import AppSettingsDialog from './components/settings/AppSettingsDialog.vue'
import type { AppSettingsResult } from './components/settings/AppSettingsDialog.vue'
import BulkAssignDialog from './components/matrix/BulkAssignDialog.vue'
import BulkConfirmDialog from './components/matrix/BulkConfirmDialog.vue'
import { useBulkAssignFlow } from './components/matrix/useBulkAssignFlow'
import { useAddProjectFlow } from './components/projects/useAddProjectFlow'
import { useScanFlow } from './components/projects/useScanFlow'
import { settingsFactsFromAdded, settingsFactsFromGet } from './components/projects/settings-facts'
import { useProjectsStore } from './stores/projects/store'
import { useSyncStore } from './stores/sync/store'
import { useLibraryStore } from './stores/library/store'
import { mapServedTreeRows, noneAssignmentMatrix } from './components/matrix/served-tree'
import { appDialogComponents, appDialogsKey, type AppDialogs } from './components/ui/app-dialogs'
import { useDialogs } from './components/ui/useDialogs'
import { useDialog } from './components/ui/useDialog'
import type { ConfirmPayload, ConfirmResult } from './components/ui/ConfirmDialog.vue'
import { useShortcuts } from './components/shell/useShortcuts'
import { createMatrixActions, matrixActionsKey } from './stores/matrix/actions'
import { matrixUiKey, reconcileSelectedTokens, useMatrixUi } from './stores/matrix/ui'
import { useCollapsePersistence } from './stores/matrix/collapse-persistence'
import type { AssignmentMatrix } from './stores/library/types'
import type { MatrixRow } from './components/matrix/tree'
import type { MatrixProject } from './stores/projects/types'
import { fireAndForget } from './lib/fire-and-forget'

// The DEV-only gallery: dynamic import + the static DEV guard keep it
// (and its registry) out of the production bundle.
const DevGallery = import.meta.env.DEV
  ? defineAsyncComponent(() => import('./dev/DevGallery.vue'))
  : null

useOsTheme()

const { t } = useI18n()

// The one app-level dialog owner (T-149): App.vue creates it, provides
// it, and renders its open windows. The stack mounts bottom→top; each
// entry's component consumes its own dialog state through the
// `dialog` prop.
const dialogs = useDialogs<AppDialogs>(appDialogComponents)
provide(appDialogsKey, dialogs)
const { current: openDialogs } = dialogs

// The manual-add flow (T-157): the one composable behind all three
// entries; the dialog states and region facts render below. The S1
// settings tail rides the seam (T-160's opener, the comment above).
const {
  start: startAddProject,
  error: addError,
  warning: addWarning,
  rootOffer: addRootOffer,
  duplicateNotice: addDuplicateNotice,
  restoreOffer: addRestoreOffer,
} = useAddProjectFlow({
  openSettings: (added) => {
    void dialogs.open('projects.settings', {
      project: settingsFactsFromAdded(added),
    })
  },
})

// The bulk-assignment flow (T-183, §7.4 UI bulk operations, S6, UI-010,
// D-347): the toolbar's "Assign to projects…" button emits
// `bulk-assign`, this component owns the flow through the composable
// (the useScanFlow posture) — the multi-select window, the shared
// 10+ confirmation and the S6 "already assigned" notice render here.
// The flow is the SERVED seam's (D-347 reading 4), and the seam is FED
// since T-453/D-428: the selection tokens are the served DB-002 ids
// (ui.ts's selectionToken — the grid writes them), each resolves
// through the library store's byId, and the flow is live in the real
// app; the seed demo world's name tokens resolve to nothing and the
// entry stays inert there — nothing opens, nothing sends. The
// toolbar's chip counts the ui
// owner's whole selection set (reading 1's two display domains: the
// chip speaks for the set, the grid's select-all for the visible
// window), and the set reconciles against the served rows (reading 9 —
// the AppToolbar filter-reconcile precedent).
//
// The scan flow (T-158): the same owner pattern as the manual-add
// flow — the entry is the empty state's "Scan folder" emit, the
// window renders below, the region alert serves the refusals. The
// refs destructure like the add flow's (the composable's ref surface;
// the Dialog OBJECT stays whole — the useDialog contract warns only
// against splitting one dialog's own state object).
const {
  start: startScan,
  error: scanError,
  dialog: scanDialog,
  state: scanState,
  selection: scanSelection,
  rescan: rescanScan,
  commit: commitScan,
  committing: scanCommitting,
} = useScanFlow({ events: { onScanProgress: ipc.events.scanProgress.on } })

// The region facts are PER-FLOW, but the region is ONE: either flow's
// start clears BOTH facts, so a stale refusal can neither hide the
// new attempt's own (the v-if chain renders one alert) nor resurrect
// under it. SINCE T-177 the region carries a third producer — the
// matrix header's project writes (D-360, the store's writeError,
// rendered first) — and the clearing map is ASYMMETRIC: the add/scan
// starts clear the matrix write's fact too (the wrappers below), but
// a matrix write start clears only its own. The residual is honest
// and accepted (round-2 P3-1): after a matrix refusal has masked a
// stale add/scan one, a CANCELLED matrix write leaves the region to
// the older attempt's refusal — it resurfaces because it was never
// addressed, not because a stale fact survived its own start. The
// wrappers are every entry's bound — the toolbar button, the
// empty-state pair, the §11.3 shortcut and the MatrixFrame scan emit.
const startAddEntry = (): void => {
  scanError.value = null
  // The region is ONE (D-360 reading 4): the matrix header's project
  // writes record their refusals in the store's writeError — a flow
  // start here must not leave a stale one surviving beside or under
  // this attempt's own fact.
  projectsStore.writeError = null
  startAddProject()
}
const startScanEntry = (): void => {
  addError.value = null
  projectsStore.writeError = null
  startScan()
}

// The Activity window (T-213, §7.7 UI row): the shell-local owner
// per the T-149 owner rule (not a registry kind — the ScanDialog
// posture, D-302 reading 1). The toolbar's Activity button is the
// spec's UI-001 entry; the window fetches its own page, options and
// limits, and its filter model survives reopening on its own.
const activityDialog = useDialog<void, ActivityDialogResult>()
const openActivity = (): void => activityDialog.show(undefined)

// The Help window (T-214, HLP-001…005): the same shell-local owner
// posture (D-306 reading 1). The toolbar's "?" button is the UI-001
// entry and F1 the §11.3 row — both land here; the window renders
// the app-resources registry through markdown_preview on its own.
const helpDialog = useDialog<void, HelpResult>()
const openHelp = (): void => helpDialog.show(undefined)

// The create-instruction window (T-185, LIB-002's create mode, S3):
// the same shell-local owner posture (D-309 reading 1 — the
// T-149/T-214 owner rule). The toolbar's "+ New instruction" button
// (the UI-012 entry) and the gated §11.3 Ctrl/Cmd+N row — both land
// here; the window derives its section select from the library
// store (its own read on open), creates through the store action,
// and closes the tree refreshed.
const createDialog = useDialog<void, CreateInstructionResult>()
const openCreateInstruction = (): void => createDialog.show(undefined)

// The Settings window (T-206, DEF-001…005): the same shell-local
// owner posture (the T-149 owner rule — the ActivityDialog/Help
// precedent). Both entries land here: the §11.3
// Ctrl/Cmd+, row (UNGATED: it opens on top of an open dialog, the
// spec's own sentence) and the toolbar's Settings button (its wire
// is T-435 — the D-317 forced-deviation follow-up; one handler, this
// seam). The window is self-contained (the void payload): it loads
// the settings store on mount and applies every control change
// (D-317 reading 1).
const settingsDialog = useDialog<void, AppSettingsResult>()
const openSettings = (): void => settingsDialog.show(undefined)

// The close-during-sync ask (T-205, §9.4's closing paragraph,
// D-369): the shell-local owner (the posture above — the ask is a
// window-level concern: the whole app exits). The TRIGGER is the sync
// store's third seam's fact (`sync://close-confirmation`, the backend
// interception's ask, D-219 — the store's production subscription
// over that seam rides the events wiring at this setup, T-455; the
// subscriptions precede the first load, D-348 reading 5); the
// renderer is the shared ConfirmDialog (the D-352 idiom: the payload
// composed from the sync catalog at show() time, the primary tone —
// confirming is the safe arm, the current write finishes before the
// exit). The result watcher answers through the store: 'confirm' →
// `sync_confirm_exit` sent (the closing is the backend's), every
// other verdict → the fact dismissed and NOTHING sent — the run
// continues untouched.
const syncStore = useSyncStore()
const closeConfirmDialog = useDialog<ConfirmPayload, ConfirmResult>()

function showCloseConfirm(): void {
  closeConfirmDialog.show({
    title: t('sync.closeConfirmTitle'),
    message: t('sync.closeConfirmMessage'),
    confirmLabel: t('sync.closeConfirmConfirm'),
    cancelLabel: t('sync.closeConfirmCancel'),
    tone: 'primary',
  })
}

// The ask watcher: the store fact opening the ask. `immediate` is
// load-bearing: the fact is the STORE's, the dialog is THIS shell's —
// a fact already true at setup (the facade wiring landing before the
// mount, a remount, HMR) must open the ask without a change to fire
// the watcher, and no later event can recover it: true over true is
// no change, so a second ask does not fire this watcher at all (the
// `!open` guard is the defensive half for a false→true transition
// arriving while the dialog is open — round-2 P3-2's mechanism note).
watch(
  () => syncStore.closeConfirmationPending,
  (pending) => {
    if (pending && !closeConfirmDialog.open) showCloseConfirm()
  },
  { immediate: true },
)

// The result watcher (the D-352 idiom; `null` is not a verdict —
// show() resets it). The confirmed arm's rejection leaves the ask
// standing and the dialog re-opens (the explicit re-show here — the
// pending watcher cannot re-fire, the fact never changed): the wire's
// only Err is D-219's missing-state fallback (a wiring-bug class, no
// designed error surface), and the ask simply stays answerable
// (retry or decline).
watch(
  () => closeConfirmDialog.result,
  (verdict) => {
    if (verdict === null) return
    if (verdict === 'confirm') {
      void syncStore.confirmExit().catch(() => {
        if (syncStore.closeConfirmationPending && !closeConfirmDialog.open) showCloseConfirm()
      })
    } else {
      syncStore.dismissCloseConfirmation()
    }
  },
)

// The §10 startup-refusal modes (T-219 the recovery, T-220 the
// message pair): the startup probe's verdict, three DISJOINT arms —
// the envelopes' codes/keys cannot co-occur (D-332's trigger
// reading). While any arm holds, its screen replaces this whole
// shell — and the §11.3 layer below gates every row off (the
// T-219 round-1 P2-2 fix generalized: a combo firing on a mode
// screen must not start a flow — the folder picker would open from
// a mode that has no projects — nor set a window state that would
// pop the moment the shell returns).
const recoveryMode = ref(false)
/** The too-new envelope, when the probe's refusal named the gate. */
const tooNew = ref<AppErrorWire | null>(null)
/** The migration-failure envelope, when the refusal named the override key. */
const migrationFailed = ref<AppErrorWire | null>(null)
/** True while ANY startup-refusal screen replaces the shell. */
const startupModeActive = computed(
  () => recoveryMode.value || tooNew.value !== null || migrationFailed.value !== null,
)

// The §11.3 dispatch (T-151): the layer owns the gate; this component
// passes only the seams. Every seam is gated by the startup-refusal
// modes above — a mode screen has no shortcut surface (the T-219
// round-1 P2-2 fix, generalized to all three arms). The toolbar's
// template ref serves the search seam (the input's focus is the
// toolbar's own expose).
const toolbar = useTemplateRef<InstanceType<typeof AppToolbar>>('toolbar')
/** The sync panel's template ref: the §11.3 Run sync row's seam (the
 * panel's exposed `run()` — the same entry its button uses, T-199). */
const syncPanel = useTemplateRef<InstanceType<typeof SyncPanel>>('syncPanel')
const shellAction =
  (action: () => void): (() => void) =>
  (): void => {
    if (startupModeActive.value) return
    action()
  }
useShortcuts({
  actions: {
    search: shellAction(() => toolbar.value?.focusSearch()),
    addProject: shellAction(startAddEntry),
    openHelp: shellAction(openHelp),
    newInstruction: shellAction(openCreateInstruction),
    openSettings: shellAction(openSettings),
    runSync: shellAction(() => {
      void syncPanel.value?.run()
    }),
  },
})

// The matrix's UI-state owner and its ONE actions object (T-153, the
// 2026-11-26 review's ruling): created here, exactly once, and passed
// down through the typed InjectionKeys — the matrix's cards adopt them
// from below (injectMatrixUi/injectMatrixActions) instead of forking
// the state or threading emits through every row. The state starts at
// its defaults; the actions are live where their behavior cards landed
// (the cell's main-variant toggle, T-173) and shape stubs until then
// (the stub throw is the wiring-bug alarm). The instance stays here:
// the toolbar's chip and the bulk flow read the same owner.
const matrixUi = useMatrixUi()
provide(matrixUiKey, matrixUi)
// UI-004's persistence half (T-430/D-394): the one bridge between the
// owner's collapse set and the §6.5 `ui.tree_collapse` key — the
// startup adoption and the save-on-change live in the composable (the
// load/write postures and the D-304 fold discipline are its comments).
useCollapsePersistence(matrixUi)

// The bulk-assignment flow (T-183/D-347): the shell's composable owns
// the machine (the served seam's guard, the fire-time derivation, the
// 10+ confirmation, the S6 notice); this component renders its two
// windows and the notice below and passes the entry.
const {
  start: startBulkAssign,
  dialog: bulkAssignDialog,
  confirmDialog: bulkConfirmDialog,
  selection: bulkSelection,
  variantId: bulkVariantId,
  notice: bulkNotice,
} = useBulkAssignFlow({ ui: matrixUi })

/** The toolbar chip's count — the ui owner's WHOLE set (D-347 reading
 *  1: the chip speaks for the selection the bulk will operate on;
 *  the grid's select-all speaks for the visible window). */
const selectedCount = computed(() => matrixUi.selectedRowIds.value.size)
/** The ONE actions owner (T-153) — carrying the dialogs owner so the
 *  cell's custom-editor entry (T-188) and the header's preview entry
 *  (T-478) open the app-level windows. */
provide(
  matrixActionsKey,
  createMatrixActions(dialogs, {
    // The pencil's settings opener (T-511, PRJ-008; D-304 reading 6's
    // recorded follow-up): the served row reads through `project_get`
    // at fire time and the window opens on the mapped facts — the twin
    // of the add-flow opener above (settingsFactsFromAdded). The
    // guards keep the stale windows shut: a refused read (a stale id
    // answers the typed E_VALIDATION), a non-active answer (the
    // column was archived between render and click), and a mapper
    // vocabulary throw (a wire lie — the same catch, the window never
    // renders garbage) all open nothing — the settings window edits an
    // ACTIVE row through a truth-holding answer, and a stale click is
    // the inert arm (the archive-ask's stale-id posture). The catch
    // swallows a non-envelope failure too (a wiring/IPC bug) — the
    // ArchiveProjectDialog read posture, documented here as there; the
    // refusal records into no region slot: the region's typed slots
    // are the load/write refusals (D-439); a per-entity read has none.
    open: (projectId) => {
      void (async () => {
        try {
          const answer = await ipc.commands.projectGet(projectId)
          if (answer.state !== 'active') return
          fireAndForget(
            dialogs.open('projects.settings', { project: settingsFactsFromGet(answer) }),
          )
        } catch {
          return
        }
      })()
    },
  }),
)

// The library store (the matrix's FIRST-COLUMN source since T-444,
// D-403; D-379's warm start): loaded once at mount (and after the
// recovery screen's re-probe), so the tree is warm for the Activity
// journal's entity names too. The three matrix feeds below are
// computeds over the store — every write fold (a hide/restore, a
// rename, a move) replaces the store's rows and the grid re-renders
// through the mapping.
const libraryStore = useLibraryStore()

/**
 * The library rows in document order (the matrix body): the served
 * tree mapped through served-tree.ts — depth = level − 2, the
 * ALG-021 walk, the D-199 skip pair and the LIB-001 facts verbatim
 * (the module's own doc). Empty until the store's read lands and on
 * a failed one (the honest empty state renders).
 */
const library = computed<readonly MatrixRow[]>(() => mapServedTreeRows(libraryStore.rows))

/**
 * The concealed-instruction number next to "Show hidden" (D-14): the
 * store's own served count — never recounted client-side.
 */
const hiddenCount = computed(() => libraryStore.hiddenCount)

/**
 * The NFR-023 launch fact (T-168): this launch runs as root on Linux.
 * Read once on mount from `app_info`; false until it resolves and on
 * any platform the backend does not flag — the banner renders nothing.
 */
const runningAsRoot = ref(false)

/**
 * The data directory path (T-219, §10's first recovery fact): the same
 * `app_info` read carries it, and the command answers in recovery mode
 * too (bindings.ts:36-45 — D-049 publishes the DataRoot before the
 * open can fail), so ONE read serves both the banner and the screen.
 * Empty until it resolves; a failed read leaves it empty and the
 * screen renders its own honest unavailable line.
 */
const dataDir = ref('')

/**
 * The §5.5 fresh-database fact (T-221): this launch created the
 * database from scratch. The same mount read carries it (one read,
 * one owner — the third fact of the answer); false until it resolves,
 * on every already-existing-database launch, in recovery mode (the
 * backend degrades it), and on a failed read — the notice renders
 * nothing.
 */
const dbCreatedFresh = ref(false)

// The projects store (T-153): its landed load() is the startup probe's
// read — `projects_list(null)`, a database-backed read whose refusal
// is the verdict the three facade predicates classify (the recovery
// envelope, D-330 reading 1; the too-new gate and the migration
// override key, D-332). The healthy answer folds into the store's
// columns (the store's own semantics); the matrix renders that real
// list since T-511 (the columns computed below).
const projectsStore = useProjectsStore()

/**
 * The tracked projects — the filter options AND the matrix columns
 * (T-511): the projects store's served `ProjectColumn`s (the wire
 * order, ALG-001), every store fold re-rendering the columns through
 * this computed. The DEV seed's projects left with the gallery
 * (T-444's posture extended: the seed stays the gallery's and the
 * specs' fixtures).
 */
const projects = computed<readonly MatrixProject[]>(() => projectsStore.columns)

/**
 * The assignment cells, keyed by instruction name then project name —
 * the honest NONE matrix over the mapped rows × the fed projects
 * (served-tree.ts's `noneAssignmentMatrix`, D-403 reading 4): the
 * grid resolves a row's cells as `assignments[row.name][project.name]`
 * and the seed matrix holds only the demo's names — without the
 * composition a served row's render would throw. Every cell is
 * `{ state: 'none', dirty: false }` and the cells' sends stay inert
 * exactly as today (no id pair passes into MatrixCell — the cell
 * family's wiring). The cell conversion replaces this composition
 * with the store's id-keyed derivation; the columns are the store's
 * served list since T-511, and the composition still keys by NAME —
 * the cell family's seam (§6.9's duplicate-name warning makes twin
 * names reachable, so the id-keyed matrix is that family's own
 * reading).
 */
const assignments = computed<AssignmentMatrix>(() =>
  noneAssignmentMatrix(library.value, assignmentProjectNames.value),
)

/**
 * The composition's project-name list, referentially stable across the
 * store's status folds (the round-1 P3-7): an availability/file-changed
 * fold replaces the columns array but rarely the NAME SET, and the
 * none-composition is keyed by names — so this compute holds its
 * previous array identity until a name actually moves, and the
 * assignments compute above skips its rebuild (at the gallery's set L
 * a status fold would otherwise rebuild the whole instructions ×
 * projects product for an identical key set).
 */
const assignmentProjectNames = computed<readonly string[]>((previous) => {
  const names = projects.value.map((project) => project.name)
  if (
    previous !== undefined &&
    previous.length === names.length &&
    names.every((name, at) => name === previous[at])
  ) {
    return previous
  }
  return names
})

/**
 * The matrix region's UI-011 error fact (T-434/D-439): the ONE
 * display fact App.vue resolves from the family's store-held
 * refusals — the recorded library writes first (the `writeError`
 * the actions layer and the bulk flow keep, the D-360 twin idiom),
 * then the library read (the warm start's `loadFailed` — the
 * obligation's startup-load surface), then the projects read (the
 * columns read behind the mid-session dirty join — the obligation's
 * join surface; the envelope is the projects store's own, the sync
 * store's `joinFailed` derives from it). Each stands until its own
 * family's next attempt or successful read clears it; the chain
 * order is D-439 reading 7. Null at rest. The context keys name the
 * operation (AppErrorAlert's muted lead-in, `te()`-gated).
 */
const matrixRegionError = computed<MatrixRegionError | null>(() =>
  resolveMatrixRegionError({
    writeError: libraryStore.writeError,
    libraryLoadFailed: libraryStore.loadFailed,
    libraryLoadError: libraryStore.loadError,
    projectsLoadFailed: projectsStore.loadFailed,
    projectsLoadError: projectsStore.loadError,
  }),
)

// The events wiring (T-455, D-373's facade reaches its consumers):
// the four subscriptions BEFORE the first load (D-348 reading 5's
// order — a read's diff folds against the subscription's snapshot; a
// subscription after the first load loses the events the read's
// window spans). App lives the whole process, so the subscriptions
// ride the setup scope (rule 7's whole-region guard); the stores'
// stop handles release them at the unmount — the test shells' hygiene
// (the mock bus is a module singleton).
syncStore.watchProgress({ onProgress: events.syncProgress.on })
syncStore.watchCloseConfirmation({ onCloseConfirmation: events.syncCloseConfirmation.on })
projectsStore.watchAvailability({
  onAvailabilityChange: events.stateProjectAvailability.on,
})
// The registration read (the seam's own load, T-281/D-401) runs at
// this setup — BEFORE the startup probe's read, which supersedes
// it by generation (the verdict stays the probe's; D-348 reading
// 5's "before the first load" covers a read the wiring itself
// starts). Fire-and-forget: a refused registration load surfaces
// as an unhandled rejection, so the void is the file's idiom.
void projectsStore.watchFileChanges({ onFileChanged: events.stateFileChanged.on })
onUnmounted(() => {
  syncStore.stopProgressWatching()
  syncStore.stopCloseConfirmationWatching()
  projectsStore.stopAvailabilityWatching()
  projectsStore.stopFileChangesWatching()
})

// The relink refusal's restore offer (T-464, DB-015): the matrix
// header's Locate refusals land in the projects store's writeError —
// the SAME region renders it below. When the refusal's envelope
// carries the archived arm's `existing_project_id`, the region gains
// the restore offer (the add-flow's own archived_duplicate idiom):
// one offer per refusal envelope, the error stays visible beneath the
// ask, a confirmed restore runs through the store's restoreProject
// (the matrix-side refusal surface is this region — the store's
// restoreProject records nothing by design, D-282/UI-011), and
// closing the offer without restore leaves the refusal standing.
const relinkRestoreOffer = useDialog<RestoreProjectPayload, RestoreProjectResult>()
const offeredRelinkRestoreId = ref<string | null>(null)
watch(
  () => projectsStore.writeError,
  async (refusal) => {
    if (refusal === null) return
    const id = refusal.params?.existing_project_id
    if (typeof id !== 'string' || id === '') return
    // The dialog names the project: the archived window's own read
    // answers the row (the id alone would render raw); an unknown id
    // falls back to the raw form honestly. The read's await is a
    // window another refusal (or a region clear) can move — the
    // currency check keeps a superseded envelope's offer from opening
    // (the generation-gate discipline).
    await projectsStore.loadArchived()
    if (projectsStore.writeError !== refusal) return
    offeredRelinkRestoreId.value = id
    const name = projectsStore.archived.find((row) => row.id === id)?.name ?? id
    relinkRestoreOffer.show({ projectName: name })
  },
)
watch(
  () => relinkRestoreOffer.open,
  (open) => {
    if (open) return
    const confirmed = relinkRestoreOffer.result === 'restore'
    const id = offeredRelinkRestoreId.value
    offeredRelinkRestoreId.value = null
    if (!confirmed || id === null) return
    void (async () => {
      const outcome = await projectsStore.restoreProject(id)
      if (!outcome.ok) projectsStore.writeError = outcome.error
    })()
  },
)

/**
 * The startup probe (T-219 the recovery verdict, T-220 the message
 * pair): loads the store, reads the refusal into the three disjoint
 * mode arms. The two message arms keep the envelope — the screen
 * renders it (the recovery screen needs none: §10's row lists its own
 * facts). Any OTHER refusal (a busy lock, a wiring bug) keeps the
 * shell — the D-266 posture.
 */
async function checkStartupMode(): Promise<void> {
  await projectsStore.load()
  const error = projectsStore.loadError
  recoveryMode.value = error !== null && isRecoveryModeEnvelope(error)
  tooNew.value = error !== null && isDbTooNewEnvelope(error) ? error : null
  migrationFailed.value = error !== null && isMigrationFailureEnvelope(error) ? error : null
}

/**
 * The library store's warm start (D-379) — the mount's one load: the
 * tree the matrix renders AND the tree the Activity journal resolves
 * entity names against (a cold store renders plain labels). The
 * feed's failure posture is the store's: a failed read keeps the
 * empty tree (the UI-012 state renders) and records the envelope;
 * the region-level presentation is the consumption family's
 * follow-up (D-403 reading 6).
 */
async function loadLibrary(): Promise<void> {
  await libraryStore.load()
}

onMounted(async () => {
  // The root warning's fact (T-168, NFR-023), the recovery screen's
  // path fact (T-219) and the fresh-database fact (T-221, §5.5): one
  // read, three facts. A failed fetch keeps all three at their hidden
  // defaults — the shell must not break over a warning's fact, and
  // the region-level error surface is T-157's wiring, not this
  // card's.
  try {
    const info = await ipc.commands.appInfo()
    runningAsRoot.value = info.running_as_root
    dataDir.value = info.data_dir
    dbCreatedFresh.value = info.db_created_fresh
  } catch {
    // Hidden stays the honest state: no fact, no warning.
  }
  // The startup probe (T-219/T-220): the shell's first
  // database-backed read. The verdict flips the whole shell; the
  // probe's own failure posture (a busy lock, a wiring bug) is not a
  // mode — the shell stays (the D-266 posture).
  await checkStartupMode()
  // The wide gate (the round-1 review P3-1): every mode arm skips the
  // loads — a message-screen verdict must not read DEV data behind a
  // screen that replaces the shell, exactly like the recovery one.
  if (startupModeActive.value) return
  // The library store's warm start (T-444/D-403, D-379): the matrix's
  // first column AND the Activity journal read this tree. The
  // projects store's columns are already in (the startup probe's own
  // read feeds them — the columns since T-511).
  await loadLibrary()
})

/**
 * The recovery screen's `recovered` (T-219, D-330 reading 6): the
 * confirmed command resolved and manages the reopened database (the
 * command performed the hook's tail — D-049), so re-probe: a healthy
 * probe brings the shell back (the stores re-read); a probe that
 * still refuses keeps the recovery screen — the fresh verdict
 * outranks the resolved promise.
 */
async function onRecovered(): Promise<void> {
  await checkStartupMode()
  if (startupModeActive.value) return
  await loadLibrary()
}

/**
 * The selection-set hygiene (D-347 reading 9): a token no served row
 * carries is dropped wholesale — an instruction deleted while selected
 * must not keep counting (a stale chip is a lie). The derivation is
 * `reconcileSelectedTokens` (ui.ts, pure and pinned in ui.spec.ts);
 * this watch is its three-line wiring. AppToolbar's filter-reconcile
 * precedent: in the seed-era feed the arm never fired (the static
 * seed never changed); SINCE T-444 (D-403) the feed IS the served
 * world — a store fold (a hide, a delete's next read) that drops a
 * selected row's token fires this watch. The watch reads the SAME
 * list this component feeds the grid, so the tokens cannot mix
 * worlds (ui.ts's identity note).
 */
watch(library, (rows) => {
  const next = reconcileSelectedTokens(rows, matrixUi.selectedRowIds.value)
  if (next !== null) matrixUi.selectedRowIds.value = next
})
</script>

<template>
  <!-- NFR-023 (T-168, the T-219 round-1 P2-1 fix carried to every
       branch by T-220): the Linux root warning rides EVERY branch —
       the warning is a fact of this launch, not of one template
       branch: the recovery screen itself creates files (the
       pre-recovery preserve, the fresh database) and the
       migration-failed launch writes DB-004's pre-migration copy. One
       instance per branch (the landed T-219 shape, extended); the
       backend's app_info flag carries the platform gate (D-266), the
       banner renders nothing while the flag is false. -->
  <!-- The §10 recovery mode (T-219): a corrupt startup's screen
       REPLACES the shell (the mode-screen reading, D-330 reading 2) —
       not a dialog; the §10 row names no exit but the recovery
       itself. The screen receives the data directory path from the
       mount's app_info read (answers in recovery mode too) and its
       `recovered` emit re-probes: a healthy probe brings this shell
       back. The probe's own refusal drives the flip — see
       checkStartupMode above. -->
  <template v-if="recoveryMode">
    <RootWarningBanner :running-as-root="runningAsRoot" />
    <RecoveryScreen :data-dir="dataDir" @recovered="onRecovered()" />
  </template>

  <!-- The other §10 startup refusals (T-220, DB-004 + UPD-004): the
       MESSAGE screens replace the shell the same way — both worlds
       leave no usable managed database (the too-new file is never
       opened, DB-004's own sentence; the migration-failed open left
       none managed), so the shell's data surface would render a lie.
       The screen IS the spec's message, rendered through the verdict's
       envelope (the message_key machinery): the §10 action row carries
       the advice — DB-004's "update the app", UPD-004's
       install-the-previous-version with the pre-migration copy's path
       interpolated. Neither row names screen controls — no exit, no
       buttons (the E_DB_CORRUPT row is the only one that names them);
       the actions are external advice. -->
  <template v-else-if="tooNew !== null">
    <RootWarningBanner :running-as-root="runningAsRoot" />
    <StartupErrorScreen :error="tooNew" />
  </template>
  <template v-else-if="migrationFailed !== null">
    <RootWarningBanner :running-as-root="runningAsRoot" />
    <StartupErrorScreen :error="migrationFailed" />
  </template>

  <div v-else class="app">
    <h1 class="visually-hidden">{{ t('app.title') }}</h1>

    <!-- NFR-023 (T-168): the Linux root warning — the backend's
         app_info flag carries the platform gate (D-266), the banner
         renders nothing while the flag is false. -->
    <RootWarningBanner :running-as-root="runningAsRoot" />

    <!-- The §5.5 fresh-database notice (T-221): the launch created the
         database from scratch — the spec tip's "the app starts with an
         empty DB and says so" half, an informational strip in the
         banner region (role="status"; no dismissal — the spec names
         none, D-335 reading 4). The backend degrades the flag to false
         in every other world (an existing database, the mode screens),
         so only the silent fresh start renders it. -->
    <FreshDbNotice :db-created-fresh="dbCreatedFresh" :data-dir="dataDir" />

    <AppToolbar
      ref="toolbar"
      :projects="projects"
      :hidden-count="hiddenCount"
      :selected-count="selectedCount"
      @add-project="startAddEntry"
      @open-activity="openActivity"
      @open-settings="openSettings"
      @open-help="openHelp"
      @new-instruction="openCreateInstruction"
      @bulk-assign="startBulkAssign"
    />

    <!-- The flows' region (T-157/T-158, UI-011): the ONE
         region-level error alert (the header's point-3 note) and, on
         a successful add whose folder refused the write probe, the
         §6.9 warning. The region serves the flows' refusals — which
         arise while NO dialog of the flow is open (the offer windows
         close before a refusal lands; the scan window closes itself
         on its own refusal): a dialog-owned error would render
         through BaseModal's own error region instead, since
         everything outside a modal is inert. At most one of the four
         facts shows, and the matrix write's fact reads FIRST (the
         round-1 P2-1 fix, T-177): every start clears the fact of the
         attempt it replaces — the add/scan starts clear the matrix
         write's too, and a matrix write start clears its own — so an
         addError/scanError/addWarning can only be set while
         writeError is null, and the chain's order decides only which
         STALE fact a fresh refusal hides. writeError first means a
         fresh Locate/Archive refusal is never masked behind an older
         add/scan one; the reverse staleness does not exist (any flow
         start clears writeError). -->
    <!-- The matrix header's project-write refusals (T-177, D-360
         reading 4): the projects store records the Locate/Archive
         envelope — the same region serves it (the refusal arises after
         the OS picker or the archive ask has closed, so the outside-
         dialog surface is visible and announced). The DB-015 archived
         refusal travels whole: params.existing_project_id rides the
         envelope, and the region's restore offer consumes it (the
         archived arm opens the offer — T-464, D-419). -->
    <div v-if="projectsStore.writeError" class="add-flow-region">
      <AppErrorAlert :error="projectsStore.writeError" context-key="projects.matrix.context" />
    </div>
    <div v-else-if="addError" class="add-flow-region">
      <AppErrorAlert :error="addError" context-key="projects.add.context" />
    </div>
    <div v-else-if="scanError" class="add-flow-region">
      <AppErrorAlert :error="scanError" context-key="projects.scan.context" />
    </div>
    <p v-else-if="addWarning" role="alert" class="add-warning">
      <span aria-hidden="true">⚠</span>
      {{ addWarning }}
    </p>

    <!-- The bulk flow's already-assigned notice (T-183, S6's Alt,
         D-347 reading 8): a STATUS line, not an error — the bulk
         succeeded and some checked projects were left unchanged (the
         variant-backed pairs; custom cells are MAIN-007's own story
         and never named). It clears at the next flow start — the
         epoch bump's line (T-451), and a notice settling from the
         previous run is dropped there; the ⚠ visual rides the same
         warning pattern, the role stays the polite status. -->
    <p v-if="bulkNotice" role="status" class="add-warning">
      <span aria-hidden="true">⚠</span>
      {{ bulkNotice }}
    </p>

    <!-- The library rows and assignment cells (T-364): the frame
         renders them in its tbody. SINCE T-444 (D-403) the rows are
         the mapped served tree (the library store through
         served-tree.ts) and the cells the honest none-composition;
         SINCE T-511 the project columns are the projects store's
         served list too. With an empty library the UI-012
         no-instructions empty state shows; the empty state's
         "Add project" button joins the toolbar entry through the
         same emit. -->
    <MatrixFrame
      :projects="projects"
      :rows="library"
      :assignments="assignments"
      :region-error="matrixRegionError"
      @add-project="startAddEntry"
      @scan-folder="startScanEntry"
    />

    <SyncPanel ref="syncPanel" />

    <!-- The app-level dialog windows (T-149): mounted on demand — only
         the open stack entries render; a closed window costs nothing. -->
    <component
      :is="entry.component"
      v-for="entry in openDialogs"
      :key="entry.uid"
      :dialog="entry.dialog"
    />

    <!-- The scan flow's window (T-158): the flow owner's local per
         the T-149 owner rule (not a registry kind). The state object
         prop is the ONE window state the flow folds the wire into;
         the selection model rides v-model (the commit card's input).
         BaseModal's stacked registry gives the topmost-owns-Esc
         semantics; closing the window IS the cancellation (the
         flow's close watcher, NFR-015). "Add selected" emits
         `commit` — the flow's scan_commit step closes the window on
         success and refreshes the columns through the store (T-159). -->
    <ScanDialog
      v-if="scanDialog.open"
      v-model:selection="scanSelection"
      :dialog="scanDialog"
      :state="scanState"
      :committing="scanCommitting"
      @again="rescanScan()"
      @commit="commitScan()"
    />

    <!-- The Activity window (T-213, §7.7 UI row): the shell-local
         owner per the T-149 owner rule (not a registry kind — the
         ScanDialog posture above). BaseModal's stacked registry owns
         the Esc semantics; while it is open the §11.3 gate
         suppresses the shortcuts. -->
    <ActivityDialog v-if="activityDialog.open" :dialog="activityDialog" />

    <!-- The Help window (T-214, HLP-001…005): the shell-local owner
         (D-306 reading 1). Opened by the toolbar's "?" (UI-001) and
         the ungated §11.3 F1 row — it stacks onto an open dialog per
         the spec's own sentence; BaseModal's stacked registry owns
         the Esc semantics. -->
    <HelpDialog v-if="helpDialog.open" :dialog="helpDialog" />

    <!-- The create-instruction window (T-185, LIB-002's create
         mode): the shell-local owner (D-309 reading 1). Opened by the
         toolbar's "+ New instruction" (UI-012) and the gated §11.3
         Ctrl/Cmd+N row — it never fires under an open window (the
         gate the shortcut layer reads from BaseModal). BaseModal's
         stacked registry owns the Esc semantics; the section select
         derives from the library store's own read (D-309 reading 6). -->
    <CreateInstructionDialog v-if="createDialog.open" :dialog="createDialog" />

    <!-- The Settings window (T-206, DEF-001…005): the shell-local
         owner (the ActivityDialog/Help posture above). Opened by the
         ungated §11.3 Ctrl/Cmd+, row (it stacks onto an open dialog
         per the spec's own sentence); BaseModal's stacked registry
         owns the Esc semantics. The window reads the settings store
         itself (the void payload) and applies every Defaults change
         through the store's save. -->
    <AppSettingsDialog v-if="settingsDialog.open" :dialog="settingsDialog" />

    <!-- The bulk-assignment flow's windows (T-183, D-347): the flow
         owner's locals per the T-149 owner rule (the ScanDialog
         posture). The multi-select's checked ids and the picked
         variant ride v-model (the ScanDialog selection posture); the
         shared confirmation renders the composed count line (the
         column flow's exact shape, D-324 reading 6). BaseModal's
         stacked registry gives the topmost-owns-Esc semantics. -->
    <BulkAssignDialog
      v-if="bulkAssignDialog.open"
      v-model:selection="bulkSelection"
      v-model:variant-id="bulkVariantId"
      :dialog="bulkAssignDialog"
    />
    <BulkConfirmDialog v-if="bulkConfirmDialog.open" :dialog="bulkConfirmDialog" />

    <!-- The manual-add flow's own windows (T-157): the flow owner's
         locals per the T-149 owner rule (none is a registry kind).
         BaseModal's stacked registry gives the topmost-owns-Esc
         semantics; while any of them is open the §11.3 gate suppresses
         the library shortcuts (the gate the shortcut layer reads from
         BaseModal, useShortcuts.ts). -->
    <ConfirmDialog v-if="addRootOffer.open" :dialog="addRootOffer" />
    <ConfirmDialog v-if="addDuplicateNotice.open" :dialog="addDuplicateNotice" />
    <RestoreProjectDialog v-if="addRestoreOffer.open" :dialog="addRestoreOffer" />
    <RestoreProjectDialog v-if="relinkRestoreOffer.open" :dialog="relinkRestoreOffer" />

    <!-- The close-during-sync ask (T-205, §9.4, D-369): the shell's
         local window above; the ask opens from the sync store's fact
         (the backend's sync://close-confirmation ask) and answers
         through the store's two actions. -->
    <ConfirmDialog v-if="closeConfirmDialog.open" :dialog="closeConfirmDialog" />

    <DevGallery v-if="DevGallery !== null" />
  </div>
</template>
