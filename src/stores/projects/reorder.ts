// The column-order derivation (T-179, PRJ-019/020; D-366 readings 1–2):
// the pure half of the reorder flow. The wire's `projects_reorder`
// takes the COMPLETE ACTIVE list (src/bindings.ts:800-810 — a list
// that does not name the active set exactly once each refuses
// `E_VALIDATION`), so both surfaces — the menu's "Move left / Move
// right" pair and the header drag — compose the new order HERE, over
// the store's id list, and send the answer verbatim. The grid's
// filtered view is never consulted (the D-14 filter is a READ-ONLY
// derivation; a hidden column keeps its slot in the order space).
//
// The no-op arms answer null and the callers send nothing: unknown
// ids (a stale screen), equal ids (a self-drop), the boundaries (the
// first column's left, the last column's right, a single-column
// list's both) — refusal-inert by derivation, no wire roundtrip (the
// wire would answer the same no-op; this just skips it).

/** How one column moves: a menu step (±1) or a drag placement before/
 *  after the target column (the pointer half decides, the standard
 *  convention — no dead zone on the immediate-right-neighbor drop). */
export type ColumnDropSide = 'before' | 'after'

export type ColumnMove =
  | { readonly kind: 'direction'; readonly direction: 'left' | 'right' }
  | { readonly kind: 'to'; readonly targetProjectId: string; readonly side: ColumnDropSide }

/**
 * The new complete order after moving `projectId`, or null when the
 * move is impossible or changes nothing (the D-366 reading-2 no-op
 * arms). Direction semantics: "left" takes the previous slot, "right"
 * the next (a ±1 move is a swap). Placement semantics: insert the
 * dragged id immediately before/after the target — remove the
 * dragged id first, then insert at the target's (shifted) index, so
 * [A,B,C,D] with A dropped before C is [B,A,C,D], A dropped after C
 * is [B,C,A,D], and a ±1 placement equals the matching step — the
 * two surfaces agree on adjacent columns. The no-op arms cover every
 * "already the asked state" gesture too (the canonical one: the
 * immediate-right-neighbor "before" drop) — the answer is null, the
 * callers send nothing. The input list is never mutated.
 */
export function reorderedActiveIds(
  order: readonly string[],
  projectId: string,
  move: ColumnMove,
): readonly string[] | null {
  const from = order.indexOf(projectId)
  if (from === -1) return null
  let to: number
  if (move.kind === 'direction') {
    to = move.direction === 'left' ? from - 1 : from + 1
    if (to < 0 || to >= order.length) return null
  } else {
    const targetAt = order.indexOf(move.targetProjectId)
    if (targetAt === -1 || targetAt === from) return null
    // The insertion index over the list with the dragged id gone:
    // removing an id LEFT of the target shifts the target's slot one
    // down ([A,B,C,D], A out → C sits at 1); "after" takes the next
    // gap.
    const targetShifted = from < targetAt ? targetAt - 1 : targetAt
    to = move.side === 'before' ? targetShifted : targetShifted + 1
  }
  const next = order.filter((_, at) => at !== from)
  next.splice(to, 0, projectId)
  // The identity arm: a placement that names the CURRENT order (the
  // immediate-right-neighbor "before" drop is the canonical case) is
  // the asked state — null, nothing sends (the wire would answer the
  // same verified no-op; the derivation just skips it).
  for (let at = 0; at < next.length; at += 1) {
    if (next[at] !== order[at]) return next
  }
  return null
}
