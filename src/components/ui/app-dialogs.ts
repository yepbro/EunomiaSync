// The app-level dialog registry (T-149 point 2): the kinds the
// owner's 2026-11-26 decision enumerates as useDialogs-opened — the
// windows invoked from window regions and from OTHER families:
// settings → archived projects / excluded paths / About, the "+"
// cell → the instruction editor in its custom mode, the header pencil
// → project settings. The editor's INTERNAL chain (History,
// VariantDelete, RestoreVariant, UnsavedChanges) deliberately stays
// OFF this registry: those windows' owner is the component that opens
// them (the editor), through the local useDialog primitive.
//
// The contract (`AppDialogs`) is the single source of the five kinds'
// payload/result types: the dialog components type their `dialog` prop
// through `AppDialogOf` (a type-only import — no runtime cycle), the
// owner's `useDialogs<AppDialogs>(appDialogComponents)` checks the
// map's keys against the contract's kinds, and `open()`'s payload and
// resolved result read their types from the same interface. The
// result unions carry each dialog's form-submit values plus the
// canonical `'close'` (see ./useDialog.ts `toResult`).
//
// The runtime imports are the five components themselves; the seed
// types are TYPE-ONLY (they vanish from the production bundle — the
// components' payload shapes describe real IPC data once T-150 and
// the other consumers wire it, and today's seed types are the
// skeleton's stand-ins).
import { inject, type Component, type InjectionKey } from 'vue'
import AboutDialog from '../about/AboutDialog.vue'
import InstructionEditorDialog from '../library/InstructionEditorDialog.vue'
import ArchivedProjectsDialog from '../projects/ArchivedProjectsDialog.vue'
import ExcludedPathsDialog from '../projects/ExcludedPathsDialog.vue'
import ProjectSettingsDialog from '../projects/ProjectSettingsDialog.vue'
import type { Dialog } from './useDialog'
import type { Dialogs } from './useDialogs'
import type { ArchivedProject, BackupRow, ExcludedPath } from '../../dev/seed'
import type { LibraryInstruction } from '../../stores/library/types'
import type { Project } from '../../stores/projects/types'

/** The five windows' payload→result contracts, keyed by kind. */
export interface AppDialogs {
  /** "Archived projects" — the settings link (PRJ-013…018). */
  'projects.archived': {
    payload: { readonly rows: readonly ArchivedProject[] }
    result: 'close'
  }
  /** "Excluded paths" — the settings link (§6.2 project_exclusions). */
  'projects.excluded': {
    payload: { readonly rows: readonly ExcludedPath[] }
    result: 'close'
  }
  /** "About" — the settings section's link (UPD-005, REL-004). */
  'help.about': {
    payload: {
      readonly productName: string
      readonly version: string
      readonly identifier: string
      readonly author: string
      readonly repositoryUrl: string
      readonly repositoryLabel: string
      readonly licenses: readonly string[]
    }
    result: 'close'
  }
  /** "Instruction editor" — the "+" cell's custom mode (MAIN-007,
   * MAIN-034); the library's own edit opens the same window with the
   * instruction mode. */
  'library.editor': {
    payload: {
      readonly instruction: LibraryInstruction
      readonly mode?: 'instruction' | 'custom'
      readonly projectName?: string
      readonly customText?: string
      readonly customBaseLabel?: string
    }
    result: 'save' | 'cancel' | 'close'
  }
  /** "Project settings" — the column header pencil (PRJ-008…012). */
  'projects.settings': {
    payload: {
      readonly project: Project
      readonly palette: readonly (readonly [hex: string, name: string])[]
      readonly baseFiles: readonly string[]
      readonly backups: readonly BackupRow[]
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
