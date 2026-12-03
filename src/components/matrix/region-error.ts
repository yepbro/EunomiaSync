// The matrix region's error-fact resolution (T-434, D-439): the ONE
// display fact the family's UI-011 region shows. App.vue owns the
// stores and calls this with their live facts (its computed re-evaluates
// on every fold); MatrixFrame forwards the result as the `regionError`
// prop and MatrixGrid renders it beside the grid-local drag refusal.
//
// The chain is D-439 reading 7: the recorded library write refusal
// first (the user's last ACTION failed — the more actionable fact),
// then the library read (the matrix body's own store), then the
// projects read (the columns read behind the mid-session dirty join —
// the envelope is the projects store's own; the sync store's
// `joinFailed` derives from it). Each arm stands until its own
// family's next attempt or successful read clears it (the store
// lifecycles; this function only reads). A failed read whose rejection
// was not a §7.10 envelope (`loadFailed` with a null `loadError`) is
// a wiring bug — it presents nothing (the loadError posture).
import type { AppErrorWire } from '../../ipc'
import type { CatalogKey } from '../../i18n'

/**
 * One region-level error fact of the matrix family (D-439): the §7.10
 * envelope and the context key naming the operation that failed —
 * the shape MatrixGrid renders through the house alert.
 */
export interface MatrixRegionError {
  readonly error: AppErrorWire
  readonly contextKey: CatalogKey
}

/** The facts the resolver reads (the two stores' live values). */
export interface MatrixRegionFacts {
  /** The library write family's recorded refusal (the D-360 twin). */
  readonly writeError: AppErrorWire | null
  /** The library store's read flags (`loadFailed`/`loadError`). */
  readonly libraryLoadFailed: boolean
  readonly libraryLoadError: AppErrorWire | null
  /** The projects store's read flags — the mid-session join's
   *  stood-down arm derives from these (the sync store's
   *  `joinFailed`). */
  readonly projectsLoadFailed: boolean
  readonly projectsLoadError: AppErrorWire | null
}

/**
 * Resolves the region's one display fact, or null at rest. Pure —
 * the table battery pins every arm and the precedence order.
 */
export function resolveMatrixRegionError(facts: MatrixRegionFacts): MatrixRegionError | null {
  if (facts.writeError !== null)
    return { error: facts.writeError, contextKey: 'matrix.region.writeContext' }
  if (facts.libraryLoadFailed && facts.libraryLoadError !== null)
    return { error: facts.libraryLoadError, contextKey: 'matrix.region.libraryLoadContext' }
  if (facts.projectsLoadFailed && facts.projectsLoadError !== null)
    return { error: facts.projectsLoadError, contextKey: 'matrix.region.projectsLoadContext' }
  return null
}
