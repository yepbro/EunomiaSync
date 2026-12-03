// The served-tree → matrix-rows mapping (T-444, D-403): the adoption
// module between the library store and the matrix grid. The store's
// view-models (src/stores/library/types.ts — `LibraryTreeRow` and
// friends) carry NONE of the rendering facts the matrix rows need
// besides the LIB-032 skip pair — no tree depth (headings serve the
// markdown `level`), no main text (D-187: the wire serves no variant
// content), no variant texts — and the tree geometry of an instruction
// (its indent) exists only over the LIST (ALG-021's nearest-heading
// attribution). This module is the one place that sees the list and
// supplies all of it (tree.ts's adoption note, the scope note's
// specification planted).
//
// PURE, one direction, styled after the store's mappers
// (src/stores/library/mappers.ts): the served rows in (wire order IS
// the contract — §7.3's one flat position-ordered structure, OUT-001 —
// so the mapping preserves the order and never re-sorts), the matrix
// tree rows out (tree.ts's `MatrixRow` union — the shapes the grid and
// the row fragments render). Nothing is fabricated: every served fact
// rides verbatim, and the two non-served values the row shape demands
// are documented non-facts — the empty-main marker (`text: null`) is
// the wire's own `isEmpty` oracle (D-13), and the variants' `text` is
// `''` (the content is `variant_get`'s surface, never rendered by a
// row — the name tooltip's mounted box fetches it by the row's
// `mainVariantId`, the T-355 posture).
//
// Identity: everything keys by the row id — the mapped rows carry the
// DB-002 ids the flows address (the load-bearing obligation: the
// heading flows, the hide/restore eye, the edit pencil and the
// collapse tokens go live off these ids in the live app). No match by
// a display name anywhere.
//
// A throw is a contract bug (a heading level outside the domain's 2–6,
// an instruction with no active main variant — DB-010's own
// invariant): it propagates loudly, never disguised as data. Both are
// unreachable through the command family — the backend CHECKs the
// level range and keeps exactly one active main variant per active
// instruction.

import type { Assignment, AssignmentMatrix, LibraryTreeRow } from '../../stores/library/types'
import type { MatrixHeadingTree, MatrixInstructionTree, MatrixRow } from './tree'

/**
 * Maps the served tree to the matrix's tree rows, in the wire's order.
 * Headings derive `depth = level − 2` (the level↔depth mapping's one
 * place, tree.ts) and pass the D-199 skip pair verbatim (the wire's
 * oracle — never recomputed here, the D-305 reading-2 posture); an
 * instruction indents one step under its owning heading — the nearest
 * heading ABOVE it in the list (ALG-021's literal law) — and the
 * file-start case (no heading above, the instruction opens the file)
 * renders depth 0, the written contract the round-1 P3-1 fixed.
 */
export function mapServedTreeRows(rows: readonly LibraryTreeRow[]): MatrixRow[] {
  const mapped: MatrixRow[] = []
  // The owning heading's depth for the NEXT instruction: −1 is "no
  // heading seen" — the file start, whose instruction renders depth 0
  // (−1 + 1). Every heading updates it (ALG-021: the nearest heading
  // above, whatever its level — the ownership does not skip over a
  // shallower heading).
  let ownerDepth = -1
  for (const row of rows) {
    if (row.kind === 'heading') {
      // The domain's own range (§2's `##`…`######`, the DB CHECK's
      // 2–6): a value outside it is contract corruption — the depth
      // arithmetic would render a negative or runaway indent.
      if (row.level < 2 || row.level > 6) {
        throw new Error(`a heading level outside the domain's 2–6 range: ${row.level}`)
      }
      const depth = row.level - 2
      const mappedHeading: MatrixHeadingTree = {
        kind: 'heading',
        id: row.id,
        name: row.title,
        depth,
        levelSkipped: row.levelSkipped,
        fromLevel: row.fromLevel,
      }
      mapped.push(mappedHeading)
      ownerDepth = depth
      continue
    }
    mapped.push(instructionRow(row, ownerDepth + 1))
  }
  return mapped
}

/**
 * One instruction row's mapping (the loop's body, factored for the
 * doc): the identity, the ALG-021 indent, the MAIN-009 empty marker
 * off the main variant's wire-served `isEmpty` (the D-13 oracle — the
 * rendered text itself never rides the row; the name tooltip's box
 * fetches it by `mainVariantId` at open), the LIB-001 facts (count,
 * stamps, labels — all verbatim) and the variant names for the shape's
 * list (the count chip reads `variantCount`, never `variants.length`).
 */
function instructionRow(row: Extract<LibraryTreeRow, { kind: 'instruction' }>, depth: number) {
  // DB-010: exactly one active main variant — the tooltip's identity
  // and the empty marker's oracle both read it. A miss is the
  // invariant broken: a throw, never a silently degraded row (the
  // snapshot is not stored text, D-187).
  const main = row.variants.find((variant) => variant.isMain)
  if (main === undefined) {
    throw new Error(`an instruction row with no active main variant (row ${row.id})`)
  }
  const mapped: MatrixInstructionTree = {
    kind: 'instruction',
    id: row.id,
    name: row.title,
    depth,
    // The MAIN-009 fact only: null dims the name and skips the
    // tooltip request. `''` is the non-empty MARKER — nothing renders
    // it (under `mainVariantId` the mounted box fetches its own text
    // and the snapshot never renders — InstructionTextTooltip's
    // landed contract).
    text: main.isEmpty ? null : '',
    hidden: row.state === 'hidden',
    // The variant NAMES ride (the wire serves them); the texts are
    // `''` — the content is `variant_get`'s surface (D-187), nothing
    // on the row renders it.
    variants: row.variants.map((variant) => ({ name: variant.name, text: '' })),
    variantCount: row.variantCount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    // The chips pass structurally: the label's `variantId`/`mode` stay
    // on (extra fields allowed) — the chip names the project, and the
    // entry-point family reads the projectId off the same rows
    // (T-359/D-384's obligation).
    labels: row.labels,
    mainVariantId: main.id,
  }
  return mapped
}

/**
 * The live world's assignment cells (D-403 reading 4): the FULL
 * `{state: 'none', dirty: false}` matrix over the mapped instruction
 * names × the fed projects' names — the shape the grid resolves cells
 * with (`assignments[row.name][project.name]`) and the seed's own
 * full-matrix posture. The CELLS are not the adoption card's (nor the
 * T-511 column card's) conversion; this composition keeps a served
 * row's render honest (every cell shows the unassigned square, the
 * sends stay inert) until the cell family's wiring replaces it — the
 * columns themselves are the store's served list since T-511. One
 * cell object is shared — the view-model is read-only.
 */
export function noneAssignmentMatrix(
  rows: readonly MatrixRow[],
  projectNames: readonly string[],
): AssignmentMatrix {
  const none: Assignment = { state: 'none', dirty: false }
  return Object.fromEntries(
    rows.flatMap((row) =>
      row.kind === 'instruction'
        ? [[row.name, Object.fromEntries(projectNames.map((name) => [name, none]))]]
        : [],
    ),
  )
}
