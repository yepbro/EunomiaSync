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
// counts it, and the shell's bulk flow (useBulkAssignFlow) consumes it
// — the served seam resolved by the tokens since T-453/D-428 (the
// identity note below).
//
// SINCE T-430/D-394 the COLLAPSE set persists between launches —
// UI-004's second half: App.vue's one-line bridge
// (collapse-persistence.ts) adopts the §6.5 `ui.tree_collapse` value
// into `collapsedSectionIds` at startup and folds every caret toggle
// back through the settings store. The other four members stay
// session view state (D-14: the filters survive the window's re-open
// in a session, never a launch).
//
// Identity (the T-453 ruling, D-428; the filter set joined with T-511):
// the sets key on the id-first token of what they hold — the served
// DB-002 id when the row (or column) carries one, the seed demo's
// display name otherwise. The collapse set derives through tree.ts's
// collapseToken (live since T-444/D-403 — MatrixHeadingRow's caret and
// the grid's collapse walk); the selection set derives through
// selectionToken BELOW (live since T-453 — the grid's checkbox,
// select-all and Shift-range writers and readers, the App.vue
// reconcile watch, and the bulk flow's served seam resolving each
// token through the library store's byId); the project-filter set
// derives through projectToken BELOW (live since T-511 — AppToolbar's
// select and its reconcile watch, the grid's visibleProjects filter).
// The writers and readers always face the SAME serving layer (App.vue's
// single source), so the tokens cannot mix worlds; the session sets
// never migrate (D-316), and the persisted collapse list's meaning
// changed with the T-444 adoption (D-394): stored name tokens match no
// id and are inert — the section renders expanded. The selection and
// filter sets are session-only (D-14) — never persisted, so their
// conversions needed no migration either. Sets are replaced wholesale
// (a new Set), never mutated in place, so the reactivity edges stay
// obvious.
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
  /**
   * The identity tokens of the projects the filter conceals from the
   * matrix; empty = all show. projectToken's vocabulary — the served
   * DB-002 ids in the live world, the seed demo's names in its own
   * (the identity note above; the token law since T-511).
   */
  readonly hiddenProjectIds: Ref<ReadonlySet<string>>
  /**
   * The selection tokens of the selected instruction rows (§7.4's bulk
   * operations): selectionToken's vocabulary — the served DB-002 ids
   * in the live world, the seed demo's names in its own (the identity
   * note above).
   */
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
 * The selection set's identity token (T-453, D-428 — the selection twin
 * of tree.ts's collapseToken, the same law): the served DB-002 id when
 * the row carries one (the live world — the mapped rows all do, D-403
 * reading 5), the display name otherwise (the seed demo's). ONE
 * derivation for every selection writer and reader — the grid's row
 * checkboxes, the select-all, the Shift-range walk (its anchor
 * included), and the reconcile function below (driven by App.vue's
 * library watch) all call it — so the tokens cannot mix within a
 * world, and the bulk flow's served seam resolves each token through
 * the library store's byId (the ids). The derivation lives HERE,
 * beside the identity note it implements and beside the reconcile that
 * keys on it; the collapse set's twin stays in tree.ts (D-403's
 * recorded home) with the law cross-referenced, not shared through a
 * store→component import.
 */
export const selectionToken = (row: {
  readonly kind: string
  readonly name: string
  readonly id?: string
}): string => row.id ?? row.name

/**
 * The project-filter set's identity token (T-511 — the column twin of
 * selectionToken, the same law): the served DB-002 id when the column
 * carries one (the live world — the store's ProjectColumn always does),
 * the display name otherwise (the seed demo's `Project`). ONE
 * derivation for every filter writer and reader — AppToolbar's select
 * (its option values, its derived value and its reconcile watch) and
 * the grid's visibleProjects filter all call it — so the tokens cannot
 * mix within a world. The derivation lives HERE, beside the identity
 * note it implements, like its selection twin; the collapse set's
 * derivation stays in tree.ts (D-403's recorded home) with the law
 * cross-referenced, not shared through a store→component import.
 */
export const projectToken = (project: { readonly name: string; readonly id?: string }): string =>
  project.id ?? project.name

/**
 * The selection-set hygiene (T-183/D-347 reading 9; the token law
 * T-453/D-428): drops every token no served instruction row carries —
 * an instruction deleted while selected must not keep counting (a
 * stale chip is a lie). The rows ride the SAME serving layer the
 * tokens came from, so the worlds cannot mix (the identity note
 * above). Answers `null` when nothing needs dropping — the caller
 * writes only on a real change (no no-op writes). Pure: the App.vue
 * watch and this table share one derivation.
 */
export function reconcileSelectedTokens(
  rows: readonly { readonly kind: string; readonly name: string; readonly id?: string }[],
  selected: ReadonlySet<string>,
): ReadonlySet<string> | null {
  if (selected.size === 0) return null
  const served = new Set(rows.filter((row) => row.kind === 'instruction').map(selectionToken))
  const surviving = [...selected].filter((token) => served.has(token))
  if (surviving.length === selected.size) return null
  return new Set(surviving)
}
