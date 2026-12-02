// The library and assignments domain's component-facing types (T-154,
// the wire → view-model boundary of the 2026-11-26 architecture review,
// R3; the T-153 rule binding for this card).
//
// The `Variant`/`LibraryRow`/`Assignment` family below moved here
// VERBATIM from src/dev/seed/types.ts: these are the types the matrix
// and editor components read, and production code must not depend on
// the DEV seed for them — the seed now imports them FROM this module
// (dev depends on production, never the reverse). The shapes are
// unchanged on purpose: the import flips are line-only.
//
// The OTHER half of the boundary is the store's own view-model family
// (`LibraryTreeRow` and friends): mapped from `library_get`'s wire
// answer by src/stores/library/mappers.ts, keyed by the row id — the
// seed's name-keyed shapes stay the demo's data model and are never
// served by the store (the R3 identity rule: everything keys by id,
// never by a display name).
//
// The store serves the Assignments section too (one card, one read:
// `library_get`'s inline `project_labels` ARE the assignment read
// side): `AssignmentCell` is the id-keyed twin of the seed's
// `Assignment` — the cell state derived from the label's mode (D-268)
// plus the named variant's `is_main`/`is_empty` flags, never from
// client-side text inspection (emptiness is ALG-002's backend oracle;
// the wire serves its verdict as the flag, LIB-014/D-13).

/** An alternative variant of an instruction (demo VARIANTS entries). */
export type Variant = {
  readonly name: string
  readonly text: string
}

/**
 * One library-tree heading row (`## General`, `### Communication` —
 * demo `row-heading`). `depth` is the tree indent the mock-up renders
 * via `--depth`: 0 is a top-level section, 1 a nested one.
 */
export type LibraryHeading = {
  readonly kind: 'heading'
  readonly name: string
  readonly depth: 0 | 1
}

/**
 * One instruction row (demo rows with `.name`). `depth` follows the
 * parent heading (1 under a top-level section, 2 under a nested one).
 * `text: null` is the empty instruction (MAIN-009: the text is not
 * written yet — the mock-up dims the name). `hidden` is LIB-005…007.
 * `variants` lists the ALTERNATIVE variants; the main variant is
 * implicit. The demo materializes `Variant 1` with the main text for
 * its "1 variant" rows (app.js builds it lazily) — the seed stores it
 * explicitly so every displayed count is data, not a rule.
 */
export type LibraryInstruction = {
  readonly kind: 'instruction'
  readonly name: string
  readonly depth: 1 | 2
  readonly text: string | null
  readonly hidden: boolean
  readonly variants: readonly Variant[]
}

/** A library row in document order: a heading or an instruction. */
export type LibraryRow = LibraryHeading | LibraryInstruction

/**
 * One matrix cell: the assignment of an instruction to a project.
 * A discriminated union on `state`: only the `variant` state carries a
 * variant name, so an unnameable "variant assignment" cannot be built.
 * `dirty` marks a change made in the app that the next sync writes —
 * the DEMO's "(changed)" cells (a session-baseline hint in §11.2's
 * terms, D-125; the store's id-keyed `AssignmentCell` below correctly
 * carries no persisted per-cell flag — the wire serves none). The
 * `custom` arm is the
 * per-project custom text (§11.2, MAIN-007/MAIN-034, T-364): `mode`
 * is the replace/extend radio of MAIN-034, and `base` names the base
 * variant of an extend cell — the variant assigned when "+" was
 * pressed, fixed while the cell stays custom (a replace cell has no
 * base). An EMPTY VARIANT is not a state of its own: it is a `main` or
 * `variant` assignment whose variant's text is empty (LIB-014/D-13) —
 * the rendering derives it (an instruction with `text: null` has an
 * empty main variant).
 */
export type Assignment =
  | { readonly state: 'none'; readonly dirty: boolean }
  | { readonly state: 'main'; readonly dirty: boolean }
  | { readonly state: 'variant'; readonly variant: string; readonly dirty: boolean }
  | {
      readonly state: 'custom'
      readonly mode: 'replace' | 'extend'
      readonly base?: string
      readonly dirty: boolean
    }

/** Assignments keyed by instruction name, then by project name. */
export type AssignmentMatrix = Readonly<Record<string, Readonly<Record<string, Assignment>>>>

/*
 * The store's view-model family below (T-154): the shapes the library
 * store serves, mapped from `library_get`'s wire answer (the contract
 * facade's `LibraryGetResultWire`/`LibraryTreeItemWire` types — the
 * only raw shapes; nothing raw crosses out of the store).
 */

/** The §6.4 state a library row serves (the wire's `state` string,
 * narrowed by the mapper — an unexpected literal is a contract bug). */
export type InstructionState = 'active' | 'hidden'

/**
 * One variant of a served instruction row — the tree's own view, not
 * the editor's: the id (the identity `assignment_set` and the variant
 * commands address) and the two flags the row UI reads (DB-010's
 * `is_main`, LIB-014's `is_empty`). No content: the variant text is
 * `variant_get`'s surface (D-187), never inlined here.
 */
export type LibraryVariantRow = {
  /** The variant's id — the identity every variant command addresses. */
  readonly id: string
  /** The variant's name (§6.9, unique among the instruction's active
   * variants, NOCASE). */
  readonly name: string
  /** DB-010's main-variant flag — the click-assign default (MAIN-001)
   * and the cell's `main`/`variant` discrimination read it. */
  readonly isMain: boolean
  /** LIB-014/D-13's emptiness verdict (ALG-002's oracle, decided
   * backend-side) — the empty-variant marking reads it; an empty
   * variant stays assignable (LIB-015). */
  readonly isEmpty: boolean
}

/**
 * One project label of an instruction row (LIB-001): the chip's own
 * facts plus which variant the assignment names and the cell's mode
 * (D-268's pair — derived on the read from one target match, so they
 * cannot disagree). `variantId` is null exactly when the cell holds
 * replace-mode custom text (MAIN-007). An archived project's kept
 * assignment rows never label (DB-014).
 */
export type ProjectLabel = {
  /** The project's id — the identity the matrix column and the
   * assignment commands share. */
  readonly projectId: string
  /** The project's display name (the chip's tooltip, MAIN-028's
   * pattern). */
  readonly name: string
  /** The color-badge label, 1–6 characters (DB-042). */
  readonly label: string
  /** The palette member (DB-040) the chip renders. */
  readonly color: string
  /** The variant the assignment names (a variant target's variant or
   * an extend cell's base), null for a replace-mode custom cell. */
  readonly variantId: string | null
  /** The cell mode (D-268): `variant` — a plain variant target;
   * `replace` — custom text names no variant; `extend` — the extend
   * cell keeps its base variant. */
  readonly mode: 'variant' | 'replace' | 'extend'
}

/**
 * One heading row of the served tree (§2 "Section heading", LIB-030).
 * `level` is the wire's markdown level (2–6); `levelSkipped` is
 * LIB-032's arrival-deeper-than-one-level flag with its pair half
 * `fromLevel` (D-199: both from one gap report, set on exactly the
 * same rows). The wire's `created_at`/`updated_at` are deliberately
 * unmodeled — no rendering site reads them today; a card that renders
 * them widens this type and the mapper together (the D-10 note
 * pattern).
 */
export type LibraryHeadingRow = {
  readonly kind: 'heading'
  /** The row id (DB-002) — the identity every library command
   * addresses. */
  readonly id: string
  /** The heading's title (§6.9, 1–200 after trimming). */
  readonly title: string
  /** The heading level, 2–6 (`##`…`######`). */
  readonly level: number
  /** LIB-032: this heading arrives more than one level deeper than
   * the heading before it — legal input marked with the warning icon
   * (D-072), never a validation. */
  readonly levelSkipped: boolean
  /** The skipped-from level (LIB-032/D-199) — the previous heading's
   * level exactly when `levelSkipped` is true, null otherwise. */
  readonly fromLevel: number | null
}

/**
 * One instruction row of the served tree (LIB-001/008): the row facts
 * plus the inline ACTIVE variant list and the assignment labels. The
 * `state` carries the §6.4 vocabulary — the widened read serves hidden
 * rows too (the store loads them; the D-14 toggle is the UI's filter),
 * and `hiddenCount` is the answer's own number, never recounted
 * client-side. The demo-only fields (the main `text`, the depth) are
 * NOT fabricated here — the seed carries them; the matrix reads the
 * store's rows through the adoption mapping (T-444, D-403).
 */
export type LibraryInstructionRow = {
  readonly kind: 'instruction'
  /** The row id (UUIDv7 TEXT, DB-002) — the identity the assignment
   * and variant commands address. */
  readonly id: string
  /** The instruction's main name (§6.9, 1–200 after trimming). */
  readonly title: string
  /** §6.4's `active`/`hidden` — the D-14 filter and the dashed chip
   * (MAIN-013) read it. */
  readonly state: InstructionState
  /**
   * DB-002 UTC — the row's creation stamp (the wire's `created_at`,
   * verbatim). The matrix row's LIB-001 date fact renders it through
   * src/date (T-444/D-403's widening — the D-10 note pattern: this
   * type and the mapper widened together when the rendering card
   * landed).
   */
  readonly createdAt: string
  /**
   * DB-002 UTC — the row's last snapshot-visible write (the wire's
   * `updated_at`, verbatim): a title rename or a hide/restore restamps
   * it; a variant's own edits restamp the variant's row, not this one.
   */
  readonly updatedAt: string
  /** The number of ACTIVE variants (DB-010's own scope) — the card's
   * LIB-001 chip; equals `variants.length` on the wire's read. */
  readonly variantCount: number
  /** The ACTIVE variants in the store's creation order; the main one
   * is the `isMain` flag, never the place (LIB-002's "main first" is
   * the editor's display rule). */
  readonly variants: readonly LibraryVariantRow[]
  /** The colored labels (LIB-001): exactly the ACTIVE projects with
   * an assignment, in the projects' own `sort_order` — the order the
   * write fold preserves. */
  readonly labels: readonly ProjectLabel[]
}

/** One row of the served tree in wire order: a heading or an
 * instruction (§7.3: ONE flat structure for all projects). */
export type LibraryTreeRow = LibraryHeadingRow | LibraryInstructionRow

/**
 * One matrix cell as the store serves it (R3): the id-keyed twin of
 * the seed's demo `Assignment` — the cell state derived from the
 * label's mode plus the named variant's flags, never from client-side
 * text inspection. `none` is the absent assignment (the seed's sparse
 * posture: the matrix holds cells only where one stands; `cellFor`
 * answers `NONE_CELL` for every other pair). The seed's `dirty` flag
 * is deliberately absent — the wire serves no per-assignment dirty
 * fact (DB-021's unsynced-changes verdict lives on the project
 * column, T-153's).
 */
export type AssignmentCell =
  | { readonly state: 'none' }
  /** The named variant is the instruction's main one (DB-010): the
   * click-assign checkbox reads it. `isEmpty` is the variant's own
   * LIB-014 flag — the empty marking (an empty variant is not a state
   * of its own, D-13). */
  | { readonly state: 'main'; readonly variantId: string; readonly isEmpty: boolean }
  /** A non-main variant target (MAIN-001): the select renders the
   * variant's name, resolved from the row's variants by id. */
  | { readonly state: 'variant'; readonly variantId: string; readonly isEmpty: boolean }
  /** Replace-mode custom text (MAIN-007): the text is the whole cell
   * output, no variant named. The text itself stays off this surface
   * — no read command serves it (D-238/D-268: the defer narrowed to
   * the supplement text); the custom editor (T-357) opens an existing
   * custom cell on an empty field and seeds a FRESH "+" with the base
   * variant's copy fetched per opening, so the stored text survives
   * an untouched close (the D-355 dirty gate). */
  | { readonly state: 'custom'; readonly mode: 'replace' }
  /** MAIN-034's extend cell: the base variant the cell keeps beside
   * the supplement (ALG-023 composes them), with its emptiness — the
   * "+" chip and the editor title read the base's id, the marking its
   * flag. */
  | {
      readonly state: 'custom'
      readonly mode: 'extend'
      readonly baseVariantId: string
      readonly baseIsEmpty: boolean
    }

/** The absent-assignment cell — `cellFor`'s answer for every pair no
 * assignment stands on (the seed's sparse-table default, in one
 * place). */
export const NONE_CELL: AssignmentCell = { state: 'none' }

/**
 * The assignments matrix keyed by IDS (R3's identity rule): cells
 * hold only where an assignment stands —
 * `matrix[instructionId][projectId]`; everything else is `NONE_CELL`
 * (`cellFor`). The seed's name-keyed `AssignmentMatrix` stays the
 * demo's data model; the store serves this one.
 */
export type AssignmentCellMatrix = Readonly<
  Record<string, Readonly<Record<string, AssignmentCell>>>
>

/** One pair the bulk command left untouched (§7.10's answer, in the
 * view-model's id vocabulary — the raw snake_case shape never crosses
 * out of the store). */
export type AlreadyAssignedPair = {
  readonly projectId: string
  readonly instructionId: string
}

/**
 * The bulk command's answer, as the store serves it: the changed count
 * plus the untouched pairs (including custom cells, which bulk
 * operations never rewrite — MAIN-007/MAIN-034).
 */
export type BulkWriteResult = {
  readonly changed: number
  readonly alreadyAssigned: readonly AlreadyAssignedPair[]
}

/** The §6.2 revision op vocabulary (`revisions_list`'s `op` string,
 * narrowed by the mapper — an unknown literal is a contract bug and
 * throws there). `revert` is the P1 revert's reserved member
 * (LIB-028/029): it renders as a row, nothing more (D-303 reading 11). */
export type RevisionOp = 'create' | 'update' | 'hide' | 'restore' | 'delete' | 'revert'

/**
 * One History-list row, as the panel consumes it (T-195, D-303
 * reading 2): the summary's wire facts plus the entity name resolved
 * against the tree and the two derived facts the entity cell renders —
 * `entityDeleted` (a variant the tree does not hold: the name fill and
 * the Restore button's gate read it) and `restored` (a later `restore`
 * op row exists for the same entity: the Restored chip reads it).
 * `entityName` is null exactly when the tree cannot resolve the entity
 * — a deleted variant (the panel fills it from the snapshot) or, in
 * the defensive arm, a tree the row's instruction has left.
 */
export type LibraryRevisionRow = {
  readonly id: string
  readonly entityType: 'instruction' | 'variant'
  readonly entityId: string
  /** The per-entity revision number, the wire's lossless decimal
   * string (tauri-specta's own narrowing guard) — rendered verbatim. */
  readonly revNo: string
  readonly op: RevisionOp
  /** DB-002's UTC ISO-8601 stamp — the When column formats it through
   * src/date (UI-020), never by hand. */
  readonly createdAt: string
  readonly entityName: string | null
  readonly entityDeleted: boolean
  readonly restored: boolean
}

/**
 * One version view's snapshot (T-195, D-303 reading 4): the §9.8
 * canonical JSON parsed and discriminated by the row's entity — an
 * instruction version stores the name and the state, a variant version
 * the name and the text. The parser throws on any shape drift: the
 * backend validates the snapshot; the frontend never launders garbage.
 */
export type RevisionSnapshot =
  | { readonly kind: 'instruction'; readonly name: string; readonly state: InstructionState }
  | { readonly kind: 'variant'; readonly name: string; readonly text: string }
