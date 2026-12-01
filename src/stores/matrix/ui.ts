// The matrix's UI-state owner (T-153, the 2026-11-26 architecture
// review's ruling): search, the project filter, Show hidden, row
// selection and section collapsedness live HERE — deliberately OUTSIDE
// Pinia (they are view state of one screen, not domain data) and
// deliberately owned once: App.vue creates the owner with useMatrixUi()
// and provides it down through the typed `matrixUiKey`; descendants
// inject with injectMatrixUi(). A component that calls useMatrixUi()
// itself would fork the state — the name is the FACTORY's alone.
//
// The state starts at its defaults (empty query, no filter, hidden
// concealed, nothing selected, all sections expanded). SINCE T-180
// the adoption is LIVE for the search input and the project filter
// (AppToolbar writes `searchQuery`/`hiddenProjectIds`; the grid and
// the heading caret read/write `collapsedSectionIds` — D-316), and
// SINCE T-181/D-321 for the Show hidden toggle (the toolbar's
// checkbox writes `showHidden`; the grid's hidden gate consumes it).
// SINCE T-183/D-347 the row-selection set is live too: the grid's row
// checkboxes and select-all write `selectedRowIds`, the toolbar chip
// counts it, and the shell's bulk flow (useBulkAssignFlow) consumes
// it behind the served seam.
//
// SINCE T-430/D-394 the COLLAPSE set persists between launches —
// UI-004's second half: App.vue's one-line bridge
// (collapse-persistence.ts) adopts the §6.5 `ui.tree_collapse` value
// into `collapsedSectionIds` at startup and folds every caret toggle
// back through the settings store. The other four members stay
// session view state (D-14: the filters survive the window's re-open
// in a session, never a launch).
//
// Identity: the sets hold the serving layer's row identity token —
// the DB-002 row id once the matrix conversion card serves the store's
// id-keyed view-models (the end state, D-112's posture), the demo data
// model's own key (the name — the seed AssignmentMatrix's key) until
// then. The writers and readers always face the SAME serving layer
// (App.vue's single source), so the tokens cannot mix worlds; the
// session sets never migrate (D-316), and the persisted collapse list
// carries the same vocabulary with no migration either — the
// serving-world conversion card owns the meaning change of the stored
// tokens (D-394). Sets are replaced wholesale (a new Set), never
// mutated in place, so the reactivity edges stay obvious.
//
// The provide/inject idiom is app-dialogs.ts's (T-149): a typed
// InjectionKey, a throwing injector (a call outside the provider scope
// is a wiring bug, never a silent second owner).

import { inject, ref, type InjectionKey, type Ref } from 'vue'

/** The matrix's UI state, owned once by App.vue (see the module notes). */
export interface MatrixUi {
  /** The D-14 search query; '' while the search is not active. */
  readonly searchQuery: Ref<string>
  /** LIB-005…007: hidden instructions shown when true. */
  readonly showHidden: Ref<boolean>
  /** The ids of projects the filter conceals from the matrix; empty = all show. */
  readonly hiddenProjectIds: Ref<ReadonlySet<string>>
  /** The ids of the selected instruction rows (the §7.4 bulk operations). */
  readonly selectedRowIds: Ref<ReadonlySet<string>>
  /** The ids of the collapsed section headings (their rows concealed). */
  readonly collapsedSectionIds: Ref<ReadonlySet<string>>
}

/** The typed InjectionKey the owner travels down through. */
export const matrixUiKey: InjectionKey<MatrixUi> = Symbol('eunomia.matrix-ui')

/** Creates the owner — App.vue's job, exactly once (see the module notes). */
export function useMatrixUi(): MatrixUi {
  return {
    searchQuery: ref(''),
    showHidden: ref(false),
    hiddenProjectIds: ref(new Set<string>()),
    selectedRowIds: ref(new Set<string>()),
    collapsedSectionIds: ref(new Set<string>()),
  }
}

/**
 * Injects the owner (created once in App.vue). A call outside the
 * provider scope is a wiring bug — it throws rather than returning a
 * silent second owner.
 */
export function injectMatrixUi(): MatrixUi {
  const ui = inject(matrixUiKey)
  if (ui === undefined) {
    throw new Error('injectMatrixUi() called outside the App-level matrix UI provider')
  }
  return ui
}

/**
 * The selection-set hygiene (T-183/D-347 reading 9): drops every token
 * no served instruction row carries — an instruction deleted while
 * selected must not keep counting (a stale chip is a lie). The rows
 * ride the SAME serving layer the tokens came from, so the worlds
 * cannot mix (the identity note above). Answers `null` when nothing
 * needs dropping — the caller writes only on a real change (no no-op
 * writes). Pure: the App.vue watch and this table share one derivation.
 */
export function reconcileSelectedTokens(
  rows: readonly { readonly kind: string; readonly name: string }[],
  selected: ReadonlySet<string>,
): ReadonlySet<string> | null {
  if (selected.size === 0) return null
  const served = new Set(rows.filter((row) => row.kind === 'instruction').map((row) => row.name))
  const surviving = [...selected].filter((token) => served.has(token))
  if (surviving.length === selected.size) return null
  return new Set(surviving)
}
