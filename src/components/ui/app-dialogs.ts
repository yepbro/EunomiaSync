// The app-level dialog registry (T-149 point 2): the kinds the
// owner's 2026-11-26 decision enumerates as useDialogs-opened — the
// windows invoked from window regions and from OTHER families:
// settings → archived projects / excluded paths / About, the "+"
// cell → the instruction editor in its custom mode, the header pencil
// → project settings, the header's file-preview icon and its "⋮"
// menu's first item → the file-preview window (T-359). The editor's
// INTERNAL chain (History,
// VariantDelete, RestoreVariant, UnsavedChanges) deliberately stays
// OFF this registry: those windows' owner is the component that opens
// them (the editor), through the local useDialog primitive.
//
// The contract (`AppDialogs`) is the single source of the six kinds'
// payload/result types: the dialog components type their `dialog` prop
// through `AppDialogOf` (a type-only import — no runtime cycle), the
// owner's `useDialogs<AppDialogs>(appDialogComponents)` checks the
// map's keys against the contract's kinds, and `open()`'s payload and
// resolved result read their types from the same interface. The
// result unions carry each dialog's form-submit values plus the
// canonical `'close'` (see ./useDialog.ts `toResult`).
//
// The runtime imports are the six components themselves; the payload
// shapes describe real IPC/store data as their cards wire them: the
// settings kind carries the T-160 settings view-model, the archived
// kind went void with T-439 — the window reads the projects store's
// include_archived list (D-396 readings 1/3, the excluded kind's
// posture; the seed stand-in retired with it); the excluded kind went
// void with T-167 — the window reads its own `exclusions_list`, D-310
// reading 1; the about kind carries only the T-209 opening intent —
// the window reads its own `app_info`, D-326 reading 1).
import { inject, type Component, type InjectionKey } from 'vue'
import AboutDialog from '../about/AboutDialog.vue'
import InstructionEditorDialog from '../library/InstructionEditorDialog.vue'
import ArchivedProjectsDialog from '../projects/ArchivedProjectsDialog.vue'
import ExcludedPathsDialog from '../projects/ExcludedPathsDialog.vue'
import FilePreviewDialog from '../projects/FilePreviewDialog.vue'
import ProjectSettingsDialog from '../projects/ProjectSettingsDialog.vue'
import type { Dialog } from './useDialog'
import type { Dialogs } from './useDialogs'
import type { ProjectSettingsFacts } from '../projects/settings-facts'

/** The six windows' payload→result contracts, keyed by kind. */
export interface AppDialogs {
  /** "Archived projects" — the settings link (PRJ-013…018). The
   * window is self-contained since T-439 (D-396 reading 3, the
   * ExcludedPathsDialog posture): it reads the projects store's
   * include_archived list on mount (D-10's assigned widening), so the
   * opening carries no data — the former seed-stand-in `rows` payload
   * retired with the store read. */
  'projects.archived': {
    payload: void
    result: 'close'
  }
  /** "Excluded paths" — the settings link (§6.2 project_exclusions).
   * The window is self-contained since T-167 (D-310 reading 1): it
   * reads its own `exclusions_list` on mount, so the opening carries
   * no data (the ActivityDialog void-payload posture). */
  'projects.excluded': {
    payload: void
    result: 'close'
  }
  /** "About" — the settings section's link (UPD-005, REL-004). The
   * window is self-contained since T-212 (D-326 reading 1): it reads
   * its own `app_info` on mount, so the opening carries no FACTS (the
   * ExcludedPathsDialog/ActivityDialog posture). The ONE opening
   * member is the intent, not data (T-209): `startCheck` asks the
   * update card to run the check on open — UPD-001's "Check for
   * updates" button in Settings opens About and starts the check; the
   * bare "About…" opening carries no member (the card's standard
   * mount read renders the startup verdict at rest). */
  'help.about': {
    payload: { readonly startCheck?: boolean }
    result: 'close'
  }
  /** "Instruction editor" — the "+" cell's custom mode (MAIN-007,
   * MAIN-034); the library's own edit opens the same window with the
   * instruction mode. The instruction row comes from the library
   * store by id (T-193/D-290 reading 1: the store is the variant
   * facts' single owner — the payload's former seed-shaped
   * instruction copy could not carry the variant writes). SINCE
   * T-188 the custom mode carries the cell's project id too — the
   * custom Save's `assignment_set_custom` target (the instruction
   * mode carries none; an absent id under the custom mode is the
   * dialog's mount-time throw — the earliest observable moment).
   * SINCE T-357 the custom mode's stored facts derive from the store
   * row THROUGH that id (the label's `mode` restores the radios, the
   * label's variant names the extend pair — no payload copy, the
   * same single-owner rule); `customText` stays the dialog's own
   * prefill seam for a stored text a caller already holds (no read
   * command exists today, D-187 — the real opener passes none; a
   * future read-command card fills it). The former `customBaseLabel`
   * member is gone: the dialog resolves the pair from the store row,
   * so a payload copy could only lie. */
  'library.editor': {
    payload: {
      readonly instructionId: string
      readonly projectId?: string
      readonly mode?: 'instruction' | 'custom'
      readonly projectName?: string
      readonly customText?: string
    }
    result: 'save' | 'cancel' | 'close'
  }
  /** "File preview" — the column header's file-preview icon and the
   *  column menu's first "Preview file…" item (MAIN-033, UI-002; both
   *  entry points open this ONE window until the owner picks one,
   *  D-203). The window is self-contained since T-359 (the
   *  ExcludedPathsDialog posture): the payload carries only the
   *  project id — the address — and the window reads its own
   *  `project_build_preview` on mount, rendering the answer through
   *  `markdown_preview`/MarkdownPreview (SEC-005, the M2 ruling). */
  'projects.preview': {
    payload: {
      readonly projectId: string
    }
    result: 'close'
  }
  /** "Project settings" — the column header pencil (PRJ-008…012).
   * The project facts are the settings view-model
   * (./projects/settings-facts — T-160's real-IPC payload: the stored
   * DB-040 member as the color, the id-addressed save's address). The
   * palette and the base-file list are deliberately absent: both are
   * FIXED vocabularies (project-colors' members, settings-facts'
   * PROJECT_BASE_FILES), not per-opening data — a caller list the
   * window silently ignored would be a lie in the payload. The
   * backups page is not per-opening data either: the Backups tab
   * reads its own page through the paged `backups_list` (T-164) —
   * the payload's former `backups` field is dropped (D-308 reading
   * 8's recorded follow-up). */
  'projects.settings': {
    payload: {
      readonly project: ProjectSettingsFacts
    }
    result: 'save' | 'cancel' | 'close'
  }
}

/** A kind's fully typed dialog state, for the components' `dialog` prop. */
export type AppDialogOf<K extends keyof AppDialogs & string> = Dialog<
  AppDialogs[K]['payload'],
  AppDialogs[K]['result']
>

/** The kinds' components — keyed exactly like the contract (pinned by
 * the `satisfies`; `useDialogs` re-checks both against `AppDialogs`). */
export const appDialogComponents = {
  'projects.archived': ArchivedProjectsDialog,
  'projects.excluded': ExcludedPathsDialog,
  'help.about': AboutDialog,
  'library.editor': InstructionEditorDialog,
  'projects.settings': ProjectSettingsDialog,
  'projects.preview': FilePreviewDialog,
} as const satisfies Record<keyof AppDialogs & string, Component>

/** The typed InjectionKey the owner travels down through. */
export const appDialogsKey: InjectionKey<Dialogs<AppDialogs>> = Symbol('eunomia.app-dialogs')

/**
 * Injects the app-level owner (created once in App.vue). A call
 * outside the provider scope is a wiring bug — it throws rather than
 * returning a silent second owner.
 */
export function useAppDialogs(): Dialogs<AppDialogs> {
  const dialogs = inject(appDialogsKey)
  if (dialogs === undefined) {
    throw new Error('useAppDialogs() called outside the App-level dialog provider')
  }
  return dialogs
}
