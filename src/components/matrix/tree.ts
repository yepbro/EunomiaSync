/*
 * The library tree's first-column rendering facts (T-170, MAIN-015…023,
 * LIB-032, ALG-021): the row shapes the two row fragments
 * (MatrixHeadingRow / MatrixInstructionRow) render and the level↔depth
 * mapping between the domain's markdown levels and the tree indent.
 *
 * The shapes are STRUCTURAL on purpose. The grid passes the library
 * rows through to the fragments unmodified, and the seed's demo shapes
 * (`LibraryHeading`/`LibraryInstruction` — depth capped at the demo's
 * two levels) must stay assignable: the grid compiles against these
 * types with the seed rows flowing through untouched (D-305 reading 1;
 * since T-444 the grid's `rows` prop is the MatrixRow union below —
 * the seed rows stay assignable to it). The domain, though, allows
 * heading levels 2–6 (`§2` "Section heading"), so `depth` is a plain
 * number here — the indent rendering is depth-agnostic whatever the
 * data model above it serves. The heading row also carries the
 * OPTIONAL LIB-032 skip pair (`levelSkipped`/`fromLevel`) — the
 * wire-served facts (D-199) the warning icon renders; the seed rows
 * simply omit them, and a row without the fact renders no icon.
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
 * THE ADOPTION (T-444, D-403): the served view-model
 * (`LibraryHeadingRow`/`LibraryInstructionRow`) carries none of the
 * three facts the matrix rows render besides the skip pair — no tree
 * depth (headings serve the markdown `level`; derive depth = level −
 * 2), no main text (`text` is the seed's empty-main fact; the wire
 * answers it per variant through `variant_get`, D-187) and no variant
 * texts. The mapping (served-tree.ts, this note's specification
 * planted) supplies all three plus the ALG-021 walk, not the depth
 * alone. SINCE T-171 the instruction row renders three more LIB-001
 * facts the row may carry — the count, the two DB-002 stamps and the
 * project chips — as optional fields (`variantCount`/`createdAt`/
 * `updatedAt`/`labels`): the served rows carry the count and the
 * labels verbatim (the chips light up through the mapping), and the
 * DATES ride the store's widening (LibraryInstructionRow gained
 * `createdAt`/`updatedAt` — the wire served them all along; the
 * "store-unmodeled" half of this note is done). The seed rows omit
 * every optional fact and render byte-compatibly.
 *
 * SINCE T-196 (LIB-030/031/033/037, D-341) the heading row carries the
 * same optional identity fact the instruction row gained in T-182 —
 * `id?`, the DB-002 row id the heading flows address (`heading_update`,
 * `heading_delete`; the child create's `parent`). The served rows carry
 * it verbatim (the T-444 mapping's obligation, load-bearing — the
 * served view-model has no `name`/`depth`); the seed rows omit it and
 * the row's three flows stay inert (the buttons render — the disable
 * STATES are id-independent rendering facts — but a click writes
 * nothing and opens nothing; the D-334 unfed-seam posture).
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
  /**
   * The served row's identity (T-196, D-341 — the T-171 optional-facts
   * posture): the DB-002 row id the heading flows address
   * (`heading_update`'s rename, `heading_delete`, the child
   * `heading_create`'s `parent` — the id, never the display name, the
   * R3 identity rule). The served-tree mapping (served-tree.ts,
   * T-444/D-403) carries the store's `LibraryHeadingRow` id over
   * verbatim (the row shapes are NOT directly assignable — the
   * mapping supplies `name` and `depth`); the seed rows omit the fact
   * and the row's flows stay inert (the T-173/D-334 unfed-seam
   * posture: the demo world's markup unchanged, no send ever fires,
   * no dialog ever opens).
   */
  readonly id?: string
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
 * One project chip of an instruction row's facts (T-171, LIB-001):
 * the project's own display facts the chip renders — a structural
 * twin of the served `ProjectLabel` (stores/library/types.ts) sliced
 * to what a CHIP shows. The label's `variantId`/`mode` stay off this
 * shape on purpose: naming the assigned variant is the cell's job
 * (MatrixCell's aria labels do it), the chip names the project. The
 * structural subtyping keeps the served labels verbatim-assignable
 * (extra fields allowed); the seed rows omit the fact entirely.
 */
export type MatrixProjectChip = {
  /** The project's id — the identity the chip list keys by (R3:
   *  everything keys by id, never by a display name). */
  readonly projectId: string
  /** The project's display name — the chip's tooltip AND its
   *  visually-hidden text (the same string in both, the D-305
   *  round-1 P2-1 parity pattern). */
  readonly name: string
  /** The color-badge label, 1–6 visible characters (DB-042) — the
   *  chip's visible text. */
  readonly label: string
  /** The palette member (DB-040) — the dot resolves it through the
   *  `--proj-<member>` tokens (isProjectColor guards the wire's
   *  plain string; a miss renders the muted fallback). */
  readonly color: string
}

/**
 * The tree facts an instruction row's first column renders (the
 * seed's `LibraryInstruction` with the depth ceiling lifted — the
 * indent is the owning heading's depth + 1, ALG-021's attribution,
 * wherever the data model above computes it).
 */
export type MatrixInstructionTree = {
  readonly kind: 'instruction'
  /**
   * The served row's identity (T-182, D-334 — the T-171 optional-facts
   * posture): the DB-002 row id the hide/restore sends address
   * (§7.10 `instruction_hide`/`instruction_restore`; the id, never the
   * display name — the R3 identity rule). The served-tree mapping
   * (served-tree.ts, T-444/D-403) carries the store's
   * `LibraryInstructionRow` id over verbatim (the row shapes are NOT
   * directly assignable — the served view-model has no
   * `name`/`text`/`depth` — the mapping supplies them); the seed rows
   * omit the fact, and the row's eye button then renders but stays
   * inert (the T-173 unfed-seam posture: the demo world's markup
   * unchanged, no send ever fires). The T-444 adoption feeds the
   * served rows in the live app and the flows are live there.
   */
  readonly id?: string
  /**
   * The main variant's served id (T-444/D-403; D-393/D-187): the
   * identity the name tooltip's mounted box reads `variant_get` with —
   * present, the box fetches its own text at open (the T-355 posture)
   * and the snapshot `text` never renders; absent (the seed rows), the
   * snapshot renders as before. The mapping resolves it off the
   * served row's `is_main` flag (DB-010: exactly one); the fragments
   * read it structurally (the `'mainVariantId' in row` narrowing).
   */
  readonly mainVariantId?: string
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
  /** LIB-005…007's hidden flag: the grid puts the row-hidden class on
   *  the row element (the dimmed name), and the fragment reads it for
   *  the dashed chip and the eye's hide/restore posture (T-182). */
  readonly hidden: boolean
  /** The seed's ALTERNATIVE variants — the count chip's seed-world
   *  fallback (`variants.length`; the main variant is implicit in the
   *  seed). Served rows carry `variantCount` and the ACTIVE list (the
   *  main identified by its flag, not by its place) — a mapping that
   *  serves only the alternatives here would undercount if
   *  `variantCount` were forgotten (the round-1 P3-4's wording). SINCE
   *  T-512/D-458 the optional variant `id` rides too (the seed rows
   *  omit it): the mapped rows carry the served variant id the live
   *  cell's reads narrow off (`'id' in v` — the T-174 send's
   *  `servedVariantId`, the popover's entries), and the view
   *  derivation resolves a served cell's display names by it. */
  readonly variants: readonly {
    readonly name: string
    readonly text: string
    readonly id?: string
  }[]
  /** LIB-001's count fact (T-171): the ACTIVE variants (DB-010's own
   *  scope) — the chip's source when served (the store type's own
   *  comment names `variantCount` "the card's LIB-001 chip").
   *  Optional: the seed rows omit it and the chip falls back to
   *  `variants.length` — equal on the wire's read by the store
   *  types' own contract ("equals `variants.length` on the wire's
   *  read"). */
  readonly variantCount?: number
  /** DB-002 UTC — the row's creation stamp (LIB-001, T-171). The
   *  compact visible fact renders through src/date's `formatDayMonth`,
   *  the full UI-020 form rides the tooltip and the sr label;
   *  absent (the seed rows) renders nothing — the served mapping
   *  carries the store's widened `createdAt` verbatim (D-403). */
  readonly createdAt?: string
  /** DB-002 UTC — the row's last snapshot-visible write (the wire's
   *  `updated_at` verbatim; the same rendering contract as
   *  `createdAt`). */
  readonly updatedAt?: string
  /** LIB-001's colored chips (T-171): the projects with an assignment
   *  on this instruction — the served labels verbatim (backend-derived,
   *  in the projects' own sort_order; never recomputed here, the
   *  D-305 reading-2 posture). Absent on the seed rows: no chips.
   *  SINCE T-557/D-487 the fact stays the FULL assignment set — the
   *  owner ruling takes full delivery, no cap, no counter — while the
   *  DOM renders the facts strip's clip-window over it (grid-metrics
   *  chipWindow, a rendering fact of MatrixInstructionRow): the AC
   *  ("labels match the assignments") pins THIS MODEL set against the
   *  assignment matrix, and the rendered pins state the window truth
   *  (the rendered chips are exactly the served-order prefix, no
   *  counter exists) — see MatrixTreeRows.spec.ts. The mapping passes
   *  the store's `ProjectLabel` rows structurally (the extra
   *  `variantId`/`mode` fields stay on — the chip names the project;
   *  the label's variant/mode facts ride along for the entry-point
   *  family, the T-359/D-384 projectId obligation). */
  readonly labels?: readonly MatrixProjectChip[]
}

/**
 * The matrix tree row: the union the grid's `rows` prop, MatrixFrame's
 * forwarder and the tree walks below consume (T-444/D-403 — the served
 * mapping's output shape). The seed's demo rows (`LibraryRow`) are
 * assignable to it (the 0|1 depth ceiling is a subset of `number`; the
 * absent optional facts compile), so the demo world flows through
 * unchanged; the mapped served rows carry the full depth range and the
 * served facts the optionals hold.
 */
export type MatrixRow = MatrixHeadingTree | MatrixInstructionTree

/**
 * The collapse set's identity token for a heading row (UI-004; the
 * ui.ts identity note — the serving layer's own key): the served id
 * when the row carries one (the live world — the mapped rows all do,
 * D-403 reading 5), the display name otherwise (the seed demo's). ONE
 * derivation for the writer (MatrixHeadingRow's caret) and the reader
 * (the grid's collapse walk), so the tokens cannot mix within a world.
 * The meaning of the PERSISTED `ui.tree_collapse` list changed with
 * the T-444 adoption (D-394's recorded assignment, owned here): tokens
 * stored as names match no id and are inert — the section renders
 * expanded. No migration.
 */
export const collapseToken = (row: MatrixHeadingTree): string => row.id ?? row.name

/**
 * The LIB-037 membership oracle (T-196, D-341 reading 2): the heading
 * rows whose SECTION holds at least one item, over the ordered row
 * list — the prototype's sectionEndAfter/sectionHasContent twin
 * (docs/prototype/app.js 356–374). A heading's section is §2's
 * "heading section" (ALG-060): the rows after it up to — not
 * including — the next heading of depth ≤ its own (the table end
 * closes the last heading's section). ANY row in the range counts:
 * an instruction or a nested heading, HIDDEN or COLLAPSED included —
 * the walk reads geometry alone, never a row state and never a
 * visibility filter (D-231 reading 3's backend twin), which is why
 * the caller feeds the FULL list, not the search/collapse/hidden
 * window: the disable state follows membership, and the spec's
 * refresh clause ("drag, create, section add/delete") is the list
 * replacement itself — every mutation swaps the array and re-runs
 * this walk.
 *
 * The walk keeps the stack of OPEN section headings (each new heading
 * pops the stack to its strictly-shallower chain — the same law the
 * grid's attribution walk states) and credits every row to every open
 * heading it sits inside: nested ranges nest inside the parent's
 * range, so one instruction fills the sections of its whole owner
 * chain. The returned set keys on ROW IDENTITY within the one array
 * passed in (the caller renders the same objects it walked — the
 * grid's `visibleRows` filters `props.rows` without copying members).
 * An empty set is the honest no-headings answer. One pass, linear;
 * the per-row stack scan is bounded by the domain's five levels.
 */
export const headingSectionsWithItems = (rows: readonly MatrixRow[]): ReadonlySet<MatrixRow> => {
  const nonEmpty = new Set<MatrixRow>()
  const open: MatrixRow[] = []
  for (const row of rows) {
    if (row.kind === 'heading') {
      while (open.length > 0 && open[open.length - 1]!.depth >= row.depth) open.pop()
      // The surviving (strictly shallower) open sections just gained
      // an item — this nested heading sits inside their ranges.
      for (const section of open) nonEmpty.add(section)
      open.push(row)
      continue
    }
    // An instruction (ALG-021: the nearest heading above it owns it):
    // credited to every open section it sits inside — the whole
    // strictly-shallower chain. A same-or-shallower depth is outside
    // every open section (grammar-violating input renders honestly
    // empty).
    for (const section of open) {
      if (section.depth < row.depth) nonEmpty.add(section)
    }
  }
  return nonEmpty
}

/**
 * The depth bounds of every heading's ALG-060 branch (T-197,
 * LIB-032/ALG-062): the minimum and maximum TREE DEPTH among the
 * heading rows of the section — the heading itself, its items and
 * every nested subsection, exactly the range `headingSectionsWithItems`
 * credits (the heading through the next heading of the same or a
 * shallower depth, the table end closing the last). Instructions
 * carry no level, so the walk reads heading rows alone; the bounds
 * are what the "Shift branch level ±1" arms need — the branch can
 * shift shallower only while its shallowest heading stays above
 * level 2, deeper only while its deepest stays below level 6
 * (ALG-062's whole-branch 2–6 rule; the boundary disable is computed
 * from these facts BEFORE the send, the backend's E_VALIDATION the
 * defensive backstop for stale data only).
 *
 * Same walk law as the membership set, same-shaped result: one pass,
 * linear in the list where the per-row stack scan is bounded by the
 * domain's five levels (the DB CHECK caps heading levels at 2–6 — the
 * same stated-complexity note the membership walk carries), and the
 * map keys on ROW IDENTITY
 * within the one array passed in (the caller renders the same
 * objects it walked — the membership walk's own contract), and
 * EVERY heading of the list gets an entry (the roots close at the
 * end pass). Depths, not levels: the list's own unit (the grid's
 * rows carry depth; the row converts through `headingLevel` — the
 * level↔depth mapping stays tree.ts's one place).
 *
 * The branch floor is the root's own depth, ALWAYS: ALG-060 closes a
 * branch at the first same-or-shallower heading, so every member is
 * strictly deeper than its root and the reported `min` coincides
 * with the root's depth in every reachable list (a violation would
 * mean a shallower heading inside the range — a list the closure
 * law cannot produce). The field stays for the walk's symmetric
 * min/max shape — the card's "по минимуму/максимуму" wording — not
 * as an independent fact; the DEEPER bound is the load-bearing half
 * (a branch holding a level-6 descendant blocks its deeper shift
 * however shallow its root).
 */
export type HeadingBranchLevelBounds = { readonly min: number; readonly max: number }

/**
 * The row's served identity — the optional DB-002 id fact (T-196's
 * `id?` posture, D-341) read off either row kind. Both worlds'
 * consumers face this union, and BOTH shapes declare the fact (the
 * mapped rows carry it; the seed rows omit it and the answer is
 * `undefined`) — a plain property read, no narrowing and no cast
 * (since T-444 widened the grid's and row-drag's vocabularies to
 * `MatrixRow`; the round-1 P3-3's fragment claim stands: the row
 * fragments read their OWN narrowed prop's `id` directly). The two
 * consumers reading an id through this helper are the grid (the drag
 * gate's class) and the drag (`row-drag.ts`).
 */
export const matrixRowId = (row: MatrixRow): string | undefined => row.id

export const headingBranchLevelBounds = (
  rows: readonly MatrixRow[],
): ReadonlyMap<MatrixRow, HeadingBranchLevelBounds> => {
  const bounds = new Map<MatrixRow, HeadingBranchLevelBounds>()
  const open: { row: MatrixRow; depth: number; min: number; max: number }[] = []
  for (const row of rows) {
    if (row.kind !== 'heading') continue
    // A same-or-shallower heading closes every branch it would sit
    // inside — the popped roots' ranges end right before it.
    while (open.length > 0 && open[open.length - 1]!.depth >= row.depth) {
      const closed = open.pop()!
      bounds.set(closed.row, { min: closed.min, max: closed.max })
    }
    // This heading sits inside every surviving (strictly shallower)
    // open branch — an ALG-060 range nests its subsections — so its
    // depth joins each of their bounds.
    for (const section of open) {
      section.min = Math.min(section.min, row.depth)
      section.max = Math.max(section.max, row.depth)
    }
    open.push({ row, depth: row.depth, min: row.depth, max: row.depth })
  }
  // The list end closes the still-open branches (the last root's
  // whole tail is its branch).
  for (const closed of open) bounds.set(closed.row, { min: closed.min, max: closed.max })
  return bounds
}
