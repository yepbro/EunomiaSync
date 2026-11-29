/*
 * The library tree's first-column rendering facts (T-170, MAIN-015…023,
 * LIB-032, ALG-021): the row shapes the two row fragments
 * (MatrixHeadingRow / MatrixInstructionRow) render and the level↔depth
 * mapping between the domain's markdown levels and the tree indent.
 *
 * The shapes are STRUCTURAL on purpose. The grid (T-169) passes the
 * library rows through to the fragments unmodified, and the seed's
 * demo shapes (`LibraryHeading`/`LibraryInstruction` — depth capped at
 * the demo's two levels) must stay assignable: the frozen grid compiles
 * against these types untouched. The domain, though, allows heading
 * levels 2–6 (`§2` "Section heading"), so `depth` is a plain number
 * here — the indent rendering is depth-agnostic whatever the data
 * model above it serves. The heading row also carries the OPTIONAL
 * LIB-032 skip pair (`levelSkipped`/`fromLevel`) — the wire-served
 * facts (D-199) the warning icon renders; the seed rows simply omit
 * them, and a row without the fact renders no icon.
 *
 * The mapping, one place: a heading of markdown level L indents at
 * tree depth L − 2 (level 2 → depth 0, …, level 6 → depth 4); the
 * inverse `headingLevel(depth) = depth + 2` renders the mock-up's
 * `data-level` markup fact. An instruction indents one step under its
 * owning heading (ALG-021: an instruction belongs to the nearest
 * heading above it; before the first heading it opens the file, no
 * heading — the file-start case renders depth 0, the written contract
 * the served-tree→matrix mapping implements, the round-1 P3-1). The
 * rendered indent itself — 10 px + depth · 18 px — is matrix-rows.css's
 * rule and stays there (pinned by a source pin, not re-implemented in
 * JS).
 *
 * SCOPE NOTE FOR THE ADOPTION MAPPING (the round-1 P3-2): the served
 * view-model (`LibraryHeadingRow`/`LibraryInstructionRow`) carries
 * NONE of the three facts the matrix rows render besides the skip
 * pair — no tree depth (headings serve the markdown `level`; derive
 * depth = level − 2), no main text (`text` is the seed's empty-main
 * fact; the wire answers it per variant through `variant_get`, D-187)
 * and no variant texts. The mapping must supply all three plus the
 * ALG-021 walk, not the depth alone.
 */

/**
 * The `data-level` markup fact the mock-up puts on a heading row's
 * name cell: the heading's markdown level for a tree depth (0 is a
 * level-2 heading, 4 a level-6 one — the inverse of `level − 2`).
 */
export const headingLevel = (depth: number): number => depth + 2

/**
 * The tree facts a heading row's first column renders: the seed's
 * `LibraryHeading` plus the served tree's LIB-032 skip pair
 * (`LibraryHeadingRow.levelSkipped`/`fromLevel`) as optional facts —
 * either world feeds the fragment (reading 1, D-305).
 */
export type MatrixHeadingTree = {
  readonly kind: 'heading'
  /** The heading's title. */
  readonly name: string
  /** The tree indent depth: the heading's markdown level minus 2
   *  (level 2–6 → depth 0–4). */
  readonly depth: number
  /** LIB-032: this heading arrives more than one level deeper than
   *  the heading before it — legal input marked with the warning
   *  icon. Wire-served (D-199), never recomputed client-side; absent
   *  on rows that carry no skip fact (no icon). */
  readonly levelSkipped?: boolean
  /** The skipped-from level (the pair's other half, D-199) — the
   *  previous heading's level; the tooltip interpolates it when
   *  served. */
  readonly fromLevel?: number | null
}

/**
 * The tree facts an instruction row's first column renders (the
 * seed's `LibraryInstruction` with the depth ceiling lifted — the
 * indent is the owning heading's depth + 1, ALG-021's attribution,
 * wherever the data model above computes it).
 */
export type MatrixInstructionTree = {
  readonly kind: 'instruction'
  /** The instruction's main name. */
  readonly name: string
  /** The tree indent depth: the owning heading's depth + 1 (ALG-021's
   *  attribution). The file-start case — no heading above, ALG-021's
   *  "instructions before the first heading go at the start of the
   *  file" — renders depth 0 (the round-1 P3-1's written contract;
   *  the mapping implements it). */
  readonly depth: number
  /** `null` — the empty instruction (MAIN-009): no text written yet. */
  readonly text: string | null
  /** LIB-005…007's hidden flag (the grid puts the row-hidden class
   *  on the row element; the fragment renders nothing from it). */
  readonly hidden: boolean
  /** The alternative variants (the chip's count; the main variant is
   *  implicit). */
  readonly variants: readonly { readonly name: string; readonly text: string }[]
}
