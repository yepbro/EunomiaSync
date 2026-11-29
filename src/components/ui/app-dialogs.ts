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
// payload shapes describe real IPC data as their cards wire them:
// the settings kind carries the T-160 settings view-model, the
// archived/excluded kinds still carry the skeleton's seed stand-ins
// until their read-surface cards).
import { inject, type Component, type InjectionKey } from 'vue'
import AboutDialog from '../about/AboutDialog.vue'
import InstructionEditorDialog from '../library/InstructionEditorDialog.vue'
import ArchivedProjectsDialog from '../projects/ArchivedProjectsDialog.vue'
import ExcludedPathsDialog from '../projects/ExcludedPathsDialog.vue'
import ProjectSettingsDialog from '../projects/ProjectSettingsDialog.vue'
import type { Dialog } from './useDialog'
import type { Dialogs } from './useDialogs'
import type { ArchivedProject, BackupRow, ExcludedPath } from '../../dev/seed'
<<<<<<< HEAD
import type { LibraryInstruction } from '../../stores/library/types'
import type { ProjectSettingsFacts } from '../projects/settings-facts'
=======
import type { Project } from '../../stores/projects/types'
>>>>>>> b9e65ca (feat(frontend): the editor adds a variant and makes one main — the library store's variant_create/variant_set_main actions with the record folds, the editor's data source flipped to the store (the payload shrinks to the instruction id), the star's live gate over the lifted ALG-002 mirror, and the id-keyed selection (T-193): the store folds each command's own VariantRecord (the D-283 family triage) — the create appends the mapped row and keeps variantCount in step, its emptiness deriving from wire-served facts only (the empty arm's trivial truth; the copy_main arm inheriting the current main row's own wire flag — the command copies the main's current content in the same transaction, D-189 reading 2, and this store is the only writer; the save card inherits the forward obligation to re-true the flag when it folds variant_update records), the set-main demoting every sibling per DB-010 with the wire's no-op re-send idempotent; folds that cannot place the row fall back to the gated reload, committed writes bump the read generation, refusals return { ok, error } touching nothing (the LIB-036 envelope — the typed E_VALIDATION naming id — the defensive surface behind the disabled star). The dialog reads the instruction row from the store by id (D-269 reading 4's recorded follow-up: the wire flags — id/name/isMain/isEmpty — replace the seed payload's text-derived emptiness for every non-selected row), renders the list in LIB-002's display order (the main variant always first, stably re-derived on every fold — the spec sentence wins over the prototype's flags-only promote; the store keeps creation order per its own type contract), fetches the selected variant's text through the editor's own variant_get read (D-277's command-surface note; token-guarded, the draft clearing before the answer lands; the §7.10 envelope surfacing in BaseModal's error region, a non-envelope rejection rethrowing as the wiring bug it is), and owns the ONE live draft (D-262 reading 5's follow-up lands: VariantTextField and the variant-name input become controlled defineModel bindings — the child-local draft and its equal-text swap limitation die by construction; the T-190 preview-follows-the-draft follow-up lands through the same chain). The star gate overlays the selected row's drafts live (LIB-036's 'following the text as typed'): the name arm mirrors the demo's trim rule, the body arm the ORACLE — outputsNoText lifts the mock's T-358 ALG-002 twin into the shared non-mock variant-text module (importing the mock layer would pin it into the production graph; a source-scan pin ties the two regexes byte for byte), so a whitespace-only draft stays blocked and the NBSP-only body enables (D-269's ASCII-whitespace edge, mutation-verified against a String.trim-spelled fork) — with the recorded boundary that the command judges the STORED bytes: a typed-but-unsaved body on a stored-empty variant enables the star by the acceptance literal and meets the backend's LIB-036 refusal, which the pinned end-to-end test walks (the save card owns the resolution). The Add computes the first free 'Variant N' NOCASE over the stored names (LIB-017, the prototype's freeVariantName rule, one i18n key, the walk bounded with a loud throw on a {n}-less template), calls the action with the chosen source, and selects the CREATED id from the answer — deliberately, never a position (R5; the delete-half's teeth belong to T-192, whose index-shift this id-based state forecloses) — and lands focus in the variant-name input after the draft re-key (the demo's flow); make-main keeps the selection, re-orders the promoted row to the top, and moves focus to its row button (the launching star turns disabled — focus must not drop to body; the row query is live, never a cached list). Refusals surface in BaseModal's error region (UI-011); the custom mode's payload customText seeds the field untouched (MAIN-007 — the selection machinery idles while the list is hidden). Forced consequences recorded (rule 10): the three DEV showcases rebuild over the store + mock (the fixture world's generated rows replace the seed's named ones; each showcase stages its state through the mock's own commands), and the dialog spec's fixture builder does the same — no production opener of the payload exists yet. Tests: +32 (the store's seven — both create arms with the flag crossings, the generation pin's variant twin over a REAL pre-write answer captured before the spy, the refusal envelopes, the DB-010 fold, the no-op idempotence; mappers' three; the dialog's twenty — both actions end-to-end over the mock, the first-free-name NOCASE walk, the created-id selection, the live gate's typing battery with the NBSP edge and the emptied-main badge, the refusal's error region and the real end-to-end LIB-036 refusal, the custom-mode payload text, the draft re-keying, the draft-driven preview, the wiring-bug propagation, the display-order pins; the list's seven re-keyed to ids with the action-intent and identity pins; the field's model-emit pin) — every write assertion drains the macrotask queue against a named predicate (settleUntil): the mock's recordMockRevision hashes through REAL webcrypto, a libuv round-trip a bare microtask flush misses. Mutations each red then byte-identical-green (cmp): M1 the create fold dropped (6 red), M2 the demote half dropped (2 red across the two suites: the store's DB-010 test, the dialog's make-main pin), M3/M4 the live overlays dropped (the named live tests), M5 the NOCASE walk broken (the three name oracles), M6 the created-id selection dropped, M7 the refusal envelope swallowed, M8 the fetch-on-selection dropped (5 red), M9 the oracle re-keyed to ==='' (exactly the whitespace test), M10 the count fold dropped, M11 the refusal not surfaced, M12 the mirror re-spelled trim() (exactly the NBSP test), M13/M14 the focus seams dropped (the focus pins), M15 the custom-mode early return dropped (exactly the payload-text test), M16 the row query re-cached (exactly the add-then-promote test), M17 the non-envelope swallow restored (exactly the propagation test), M18 the display reorder dropped (the two make-main order pins). Checks all exit 0: lint, format:check, typecheck, test (1054 passed). No cargo — the card touches no Rust. Two review rounds (deepseek-v4.1-flash ACCEPT WITH FIXES 1×P1/2×P2/7×P3; hy4-flash-free ACCEPT WITH FIXES 1×P2/2×P3 — all taken by amends; the third reading of round 2's P3 landed LIB-002's display rule), readings and the full battery in DECISIONS.md (T-193, D-290))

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
   * instruction mode. The instruction row comes from the library
   * store by id (T-193/D-290 reading 1: the store is the variant
   * facts' single owner — the payload's former seed-shaped
   * instruction copy could not carry the variant writes). */
  'library.editor': {
    payload: {
      readonly instructionId: string
      readonly mode?: 'instruction' | 'custom'
      readonly projectName?: string
      readonly customText?: string
      readonly customBaseLabel?: string
    }
    result: 'save' | 'cancel' | 'close'
  }
  /** "Project settings" — the column header pencil (PRJ-008…012).
   * The project facts are the settings view-model
   * (./projects/settings-facts — T-160's real-IPC payload: the stored
   * DB-040 member as the color, the id-addressed save's address). The
   * palette and the base-file list are deliberately absent: both are
   * FIXED vocabularies (project-colors' members, settings-facts'
   * PROJECT_BASE_FILES), not per-opening data — a caller list the
   * window silently ignored would be a lie in the payload. */
  'projects.settings': {
    payload: {
      readonly project: ProjectSettingsFacts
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
