/*
 * The dev screens registry (T-363; the matrix family's screens since
 * T-364): the screens the frontend skeleton has ported, listed by the
 * DEV-only gallery (DevGallery.vue) and opened through `#screen=<id>`.
 * The dialog contract for dialog components (T-149): wrap `BaseModal`
 * and take the owner's Dialog object through the required `dialog`
 * prop; a screen mounts through an owner that calls show() — the
 * gallery for the payload-less direct registrations, a showcase for
 * the rest. The showcase screens under src/dev/showcases/ are
 * small wrappers around the matrix components; they import the seed —
 * allowed here because the whole registry is reachable ONLY through
 * DevGallery.vue, which App.vue mounts behind the statically-replaced
 * DEV guard, so the registry, the showcases and the seed all ride the
 * same dead branch in a production build (the dist/ grep is the
 * standing proof; T-364's DECISIONS.md record).
 *
 * The registry titles are launcher data (dev-facing script strings,
 * rendered through interpolation, not template literals).
 *
 * The projects family (T-366) rides the same split as the library's:
 * every dialog screen through a showcase under src/dev/showcases/ —
 * since T-149 the dialogs take the owner's Dialog object (a required
 * payload; the mock-up's static "Placeholder." fallbacks are gone), so
 * a screen always mounts through an owner that calls show().
 */
import type { Component } from 'vue'
import MatrixCellStates from './showcases/MatrixCellStates.vue'
import ColumnHeaderStates from './showcases/ColumnHeaderStates.vue'
import MatrixEmptyStates from './showcases/MatrixEmptyStates.vue'
import ColumnMenuShowcase from './showcases/ColumnMenuShowcase.vue'
import VariantPopoverShowcase from './showcases/VariantPopoverShowcase.vue'
import TooltipShowcase from './showcases/TooltipShowcase.vue'
import BulkAssignShowcase from './showcases/BulkAssignShowcase.vue'
import BulkConfirmShowcase from './showcases/BulkConfirmShowcase.vue'
import InstructionEditorShowcase from './showcases/InstructionEditorShowcase.vue'
import InstructionEditorEmptyShowcase from './showcases/InstructionEditorEmptyShowcase.vue'
import InstructionEditorCustomShowcase from './showcases/InstructionEditorCustomShowcase.vue'
import HistoryShowcase from './showcases/HistoryShowcase.vue'
import RestoreVariantShowcase from './showcases/RestoreVariantShowcase.vue'
import VariantDeleteShowcase from './showcases/VariantDeleteShowcase.vue'
import HeadingShowcase from './showcases/HeadingShowcase.vue'
import UnsavedChangesDialog from '../components/library/UnsavedChangesDialog.vue'
import HideInstructionDialog from '../components/library/HideInstructionDialog.vue'
import HeadingDeleteDialog from '../components/library/HeadingDeleteDialog.vue'
import ScanShowcase from './showcases/ScanShowcase.vue'
import SettingsSchemeAShowcase from './showcases/SettingsSchemeAShowcase.vue'
import SettingsSchemeBShowcase from './showcases/SettingsSchemeBShowcase.vue'
import SettingsSchemeCShowcase from './showcases/SettingsSchemeCShowcase.vue'
import FilePreviewShowcase from './showcases/FilePreviewShowcase.vue'
import ArchivedShowcase from './showcases/ArchivedShowcase.vue'
import ExcludedShowcase from './showcases/ExcludedShowcase.vue'
import ArchiveProjectShowcase from './showcases/ArchiveProjectShowcase.vue'
import RestoreProjectShowcase from './showcases/RestoreProjectShowcase.vue'
import AddProjectShowcase from './showcases/AddProjectShowcase.vue'
import RemoveExclusionShowcase from './showcases/RemoveExclusionShowcase.vue'
/* The service screens (T-367): the sync summary in both views, the
   app settings, the activity, the help (at rest and with a query)
   and About — the data windows ride one showcase each (the registry
   stays seed-free, D-212; the parameterized-showcase pattern of the
   projects family). */
import SyncSummaryShowcase from './showcases/SyncSummaryShowcase.vue'
import SyncPendingShowcase from './showcases/SyncPendingShowcase.vue'
import SettingsShowcase from './showcases/SettingsShowcase.vue'
import ActivityShowcase from './showcases/ActivityShowcase.vue'
import HelpRestShowcase from './showcases/HelpRestShowcase.vue'
import HelpQueryShowcase from './showcases/HelpQueryShowcase.vue'
import AboutShowcase from './showcases/AboutShowcase.vue'
import RecoveryShowcase from './showcases/RecoveryShowcase.vue'
/* The other §10 startup refusals (T-220): the message screens the
   shell mounts on the too-new gate and the migration failure — one
   showcase, both arms over the producers' envelope fixtures. */
import StartupErrorShowcase from './showcases/StartupErrorShowcase.vue'
/* The §5.5 fresh-database notice (T-221): the healthy shell's
   informational strip — a forced-true fixture, the flag is never true
   in the DEV mock world. */
import FreshDbNoticeShowcase from './showcases/FreshDbNoticeShowcase.vue'
/* The NFR-023 root-warning banner (T-410): the shell's standing
   root-launch strip — a forced-true fixture beside a false arm, the
   mock's flag is fixed false (D-266), so the gallery is the only
   place the banner is visible without a sudo launch. */
import RootWarningShowcase from './showcases/RootWarningShowcase.vue'
/* The ui family (T-150): the shared confirmation renderer's two arms —
   the plain mode and the name-confirmation mode (one showcase each,
   the established pattern). */
import ConfirmShowcase from './showcases/ConfirmShowcase.vue'
import ConfirmNameShowcase from './showcases/ConfirmNameShowcase.vue'

export type Screen = {
  /** Stable id used in the `#screen=<id>` hash. */
  readonly id: string
  /** The launcher's label (dev-facing data). */
  readonly title: string
  /**
   * The screen's component. `null` is the main window itself: it is
   * not mounted by the gallery — it IS the running app — and selecting
   * it just clears the hash (closing any gallery-opened screen).
   */
  readonly component: Component | null
}

/** The ported screens, in launch order. */
export const screens: readonly Screen[] = [
  { id: 'shell', title: 'Main window (shell)', component: null },
  {
    id: 'matrix-cells',
    title: 'Matrix cells — the eight §11.2 states',
    component: MatrixCellStates,
  },
  {
    id: 'matrix-headers',
    title: 'Column headers — the five statuses',
    component: ColumnHeaderStates,
  },
  { id: 'matrix-menu', title: 'Column menu', component: ColumnMenuShowcase },
  { id: 'matrix-popover', title: 'Variant popover', component: VariantPopoverShowcase },
  { id: 'matrix-tooltip', title: 'Instruction text tooltip', component: TooltipShowcase },
  { id: 'matrix-empty', title: 'Empty states (UI-012)', component: MatrixEmptyStates },
  { id: 'matrix-bulk', title: 'Bulk assign dialog', component: BulkAssignShowcase },
  { id: 'matrix-bulk-confirm', title: 'Bulk confirm dialog', component: BulkConfirmShowcase },
  /* The library family (T-365): the editor in its three states, the
     history panel and the six confirmation/restore dialogs. */
  {
    id: 'library-editor',
    title: 'Instruction editor — the library edit (UI-003)',
    component: InstructionEditorShowcase,
  },
  {
    id: 'library-editor-empty',
    title: 'Instruction editor — the empty single variant (LIB-014, D-207)',
    component: InstructionEditorEmptyShowcase,
  },
  {
    id: 'library-editor-custom',
    title: 'Instruction editor — the per-project custom mode (MAIN-007, MAIN-034)',
    component: InstructionEditorCustomShowcase,
  },
  { id: 'library-history', title: 'History panel (LIB-026, 027)', component: HistoryShowcase },
  {
    id: 'library-restore',
    title: 'Restore variant dialog (LIB-027)',
    component: RestoreVariantShowcase,
  },
  {
    id: 'library-variant-delete',
    title: 'Variant delete confirmation (LIB-023)',
    component: VariantDeleteShowcase,
  },
  {
    id: 'library-unsaved',
    title: 'Unsaved changes dialog (UI-010)',
    component: UnsavedChangesDialog,
  },
  {
    id: 'library-hide',
    title: 'Hide instruction dialog (UI-010)',
    component: HideInstructionDialog,
  },
  {
    id: 'library-heading',
    title: 'Add/rename section dialog (LIB-030, 031)',
    component: HeadingShowcase,
  },
  {
    id: 'library-heading-delete',
    title: 'Delete section dialog (UI-010)',
    component: HeadingDeleteDialog,
  },
  /* The projects family (T-366): the scan window, the settings (one
     wrapper per scheme so every conditional block is visible), the
     file preview, the archived and excluded windows. Every dialog
     screen rides a showcase (the registry stays seed-free, D-212):
     since T-149 the dialogs take the owner's Dialog object — a
     required payload, no mock-up "Placeholder." fallback. */
  {
    id: 'projects-scan',
    title: 'Scan window (PRJ-002…007, NFR-015)',
    component: ScanShowcase,
  },
  {
    id: 'projects-settings-a',
    title: 'Project settings — scheme A (PRJ-008…012, 021)',
    component: SettingsSchemeAShowcase,
  },
  {
    id: 'projects-settings-b',
    title: 'Project settings — scheme B (PRJ-008…012, 021)',
    component: SettingsSchemeBShowcase,
  },
  {
    id: 'projects-settings-c',
    title: 'Project settings — scheme C (PRJ-008…012, 021)',
    component: SettingsSchemeCShowcase,
  },
  { id: 'projects-preview', title: 'File preview (MAIN-033)', component: FilePreviewShowcase },
  {
    id: 'projects-archived',
    title: 'Archived projects (PRJ-013…018)',
    component: ArchivedShowcase,
  },
  { id: 'projects-excluded', title: 'Excluded paths (PRJ-013…018)', component: ExcludedShowcase },
  {
    id: 'projects-archive',
    title: 'Archive confirmation (UI-010)',
    component: ArchiveProjectShowcase,
  },
  {
    id: 'projects-restore',
    title: 'Restore project confirmation (UI-010)',
    component: RestoreProjectShowcase,
  },
  {
    id: 'projects-add',
    title: 'Add-project flow (PRJ-001/003/004, T-157)',
    component: AddProjectShowcase,
  },
  {
    id: 'projects-remove-exclusion',
    title: 'Remove exclusion confirmation (UI-010)',
    component: RemoveExclusionShowcase,
  },
  /* The service screens (T-367; live over the stores since T-203,
     D-357): the sync summary, the "Unsynced changes" window (the
     mock-up's pending view, live as UnsyncedChangesDialog since
     T-200), the settings, the activity, the help's two states and
     About. */
  {
    id: 'sync-summary',
    title: 'Sync summary (MAIN-024…031, OUT-009)',
    component: SyncSummaryShowcase,
  },
  {
    id: 'sync-pending',
    title: 'Unsynced changes (MAIN-026)',
    component: SyncPendingShowcase,
  },
  { id: 'settings', title: 'Settings (DEF-001…005)', component: SettingsShowcase },
  { id: 'activity', title: 'Activity (LOG-001…006)', component: ActivityShowcase },
  { id: 'help', title: 'Help (HLP-001…005)', component: HelpRestShowcase },
  {
    id: 'help-query',
    title: 'Help — search query (HLP-001…004)',
    component: HelpQueryShowcase,
  },
  { id: 'about', title: 'About (UPD-005, REL-004)', component: AboutShowcase },
  /* The §10 recovery-mode screen (T-219): the mode screen the shell
     mounts instead of the main window on the corrupt startup's
     NoDatabase verdict — its own gallery entry, the fixture-backed
     list. */
  {
    id: 'recovery',
    title: 'Recovery screen (§10 E_DB_CORRUPT)',
    component: RecoveryShowcase,
  },
  /* The other §10 startup refusals (T-220): the message screens over
     the too-new gate and the migration failure — one entry, both
     arms. */
  {
    id: 'startup-errors',
    title: 'Startup refusals (§10 E_DB_TOO_NEW, UPD-004)',
    component: StartupErrorShowcase,
  },
  /* The §5.5 fresh-database notice (T-221): the healthy shell's
     informational strip over a forced-true fixture — the gallery is
     the only place it is visible without a real fresh launch (the
     mock's flag is fixed false). */
  {
    id: 'fresh-db-notice',
    title: 'Fresh-database notice (§5.5)',
    component: FreshDbNoticeShowcase,
  },
  /* The NFR-023 root-warning banner (T-410): both arms of the launch
     fact — the forced-true fixture shows the strip, the false arm
     stages its absence (the mock's flag is fixed false, D-266). */
  {
    id: 'shell-root-warning',
    title: 'Root warning banner (NFR-023)',
    component: RootWarningShowcase,
  },
  /* The ui family (T-150): the shared confirmation renderer (M1) —
     both arms, the gallery's demo copy over the payload. */
  {
    id: 'ui-confirm',
    title: 'Confirm dialog — plain mode (UI-010, NFR-021)',
    component: ConfirmShowcase,
  },
  {
    id: 'ui-confirm-name',
    title: 'Confirm dialog — name confirmation (UI-010)',
    component: ConfirmNameShowcase,
  },
]
