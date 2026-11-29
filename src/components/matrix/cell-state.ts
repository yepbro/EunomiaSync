// The matrix cell's state derivation (T-172, the R4 ruling of the
// 2026-11-26 architecture review; §11.2, MAIN-001…005, MAIN-007,
// NFR-019/020): ONE pure function turning the cell's three served
// inputs — the assignment, the instruction row and the column's
// project — into ONE discriminated `CellState` value. Every consumer
// of a cell's state reads the same value instead of re-deriving it:
// the template (MatrixCell.vue's shape switch), the accessible name
// (§11.2's column-3 label through `cellStateLabel`), and the future
// keyboard (§11.3: the roving tabindex skips `unavailable` cells,
// Enter needs an active select — the main/variant/empty arms) and
// bulk (MAIN-007: the custom/extend arms are the cells bulk
// operations must not touch) rules. Runtime-pure: no Vue import —
// `CatalogKey` is a type-only import (the entry-label.ts precedent)
// and the translate function is injected, so the i18n catalog stays a
// view concern. The oracle for every arm is §11.2's row table
// verbatim — cell-state.spec.ts pins all eight rows against it.
//
// SHAPE (D-311 reading 1): §11.2's rows 1–6 are the union's arms;
// rows 7–8 ride flags on every arm. Row 7's own sentence — "dimmed
// cell of ANY state above" — makes `changed` a modifier (a changed
// cell still IS one of rows 1–6; a `changed` arm would force an
// inner-state wrapper and duplicate every switch), and row 8 is a
// column-level condition (the project's status), not a cell fact.
//
// SCOPE (D-311 reading 2 as narrowed by the round-1 review's P2-1):
// this is the SEED-world derivation — the assignment input is the
// seed `Assignment` and the emptiness facts are the seed's texts
// (`text === null` / `text === ''`), which is exactly what the demo
// data model carries. The SERVED cell (the store's id-keyed
// `AssignmentCell`) is a different shape — no `dirty`, ids instead of
// display names, and the emptiness verdict as the served `isEmpty`
// flags (ALG-002's backend oracle, which must never be re-derived
// from text client-side, the store types' own header rule). The
// adoption card that moves the cell onto the wire maps
// `AssignmentCell` + the served flags into this derivation's input —
// or widens the input then; fabricating texts to fit TODAY's shape
// would reintroduce the client-side emptiness derivation the store
// forbids. The row/project inputs are structural already
// (`MatrixInstructionTree` and `ProjectColumn` type-check as-is).

import type { Assignment } from '../../stores/library/types'
import type { Project } from '../../stores/projects/types'
import type { CatalogKey } from '../../i18n'

/**
 * The structural slice of an instruction row the derivation reads:
 * both the seed's `LibraryInstruction` and the served
 * `MatrixInstructionTree` (tree.ts) satisfy it, so the cell-state
 * contract couples to neither data model (the R4 consumers — the
 * keyboard and bulk cards — call the derivation with whatever row
 * shape they hold). `text: null` is the seed's empty-main fact
 * (MAIN-009); the variants carry their texts, whose emptiness is the
 * seed's empty-variant shape (LIB-014/D-13 — an empty variant is not
 * a state of its own, the derivation derives it).
 */
export type CellStateInstruction = {
  readonly text: string | null
  readonly variants: readonly { readonly name: string; readonly text: string }[]
}

/**
 * One matrix cell's whole state (§11.2), discriminated on `kind` —
 * rows 1–6 as the arms, rows 7–8 as the flags every arm carries:
 *
 *   none    — not assigned (row 1): a bare checkbox, no select;
 *   main    — the main variant assigned (row 2);
 *   variant — a named alternative variant assigned (row 3);
 *   custom  — per-project custom text, replace mode (row 4, MAIN-007):
 *             a disabled "Custom" select, edit/delete icons, and the
 *             arm MAIN-007's bulk rule exempts;
 *   extend  — per-project custom text keeping a base variant
 *             (row 5, MAIN-034): the custom pair plus the "+" chip;
 *             `base` names it, `null` = the main variant;
 *   empty   — an empty variant assigned (row 6, LIB-014): the active
 *             select with the dashed border; `variant` names it,
 *             `null` = the empty main (the select shows "Main").
 *
 * `changed` (row 7) — the assignment differs from the session
 * baseline: the dimmed cell, the visible "(changed)" suffix, the
 * tooltip and the accessible-name suffix. `unavailable` (row 8) —
 * the column's project is unreachable: the controls render disabled
 * and the label is "Project unavailable" (the warning icon itself
 * lives in the column header).
 */
export type CellState =
  | { readonly kind: 'none'; readonly changed: boolean; readonly unavailable: boolean }
  | { readonly kind: 'main'; readonly changed: boolean; readonly unavailable: boolean }
  | {
      readonly kind: 'variant'
      /** The assigned alternative's display name. */
      readonly variant: string
      readonly changed: boolean
      readonly unavailable: boolean
    }
  | { readonly kind: 'custom'; readonly changed: boolean; readonly unavailable: boolean }
  | {
      readonly kind: 'extend'
      /** The base variant's display name; `null` = the main variant
       *  (the seed's absent `Assignment.base`). */
      readonly base: string | null
      readonly changed: boolean
      readonly unavailable: boolean
    }
  | {
      readonly kind: 'empty'
      /** The empty variant's display name; `null` = the empty main
       *  (the instruction's `text === null`). */
      readonly variant: string | null
      readonly changed: boolean
      readonly unavailable: boolean
    }

/** The union's discriminant — §11.2's rows 1–6. */
export type CellStateKind = CellState['kind']

/**
 * The label keys per arm (§11.2's column 3). `satisfies CatalogKey`
 * turns a catalog rename into a `vue-tsc` error — the compile-time
 * half of the i18n typo gate (a table-passed key is invisible to the
 * catalog-coverage scan, which only sees `t('…')` literals in .vue
 * templates).
 */
const LABEL_KEYS = {
  none: 'matrix.cell.stateNone',
  main: 'matrix.cell.stateMain',
  variant: 'matrix.cell.stateVariant',
  custom: 'matrix.cell.stateCustom',
  extend: 'matrix.cell.stateExtend',
  empty: 'matrix.cell.stateEmpty',
} as const satisfies Record<CellStateKind, CatalogKey>

/** Row 8's label — replaces the whole state label (reading 4). */
const UNAVAILABLE_KEY = 'matrix.cell.stateUnavailable' satisfies CatalogKey

/** Row 7's suffix — "the state's label, then changed". */
const CHANGED_SUFFIX_KEY = 'matrix.cell.changedSuffix' satisfies CatalogKey

/**
 * The translate function `cellStateLabel` injects — structurally the
 * vue-i18n composer's `t` (any dotted key, optional named values),
 * kept local so this module never imports the runtime i18n setup.
 */
export type CellStateTranslate = (key: string, values?: Record<string, unknown>) => string

/**
 * The cell's state (§11.2) from its three served inputs — the R4
 * ruling's ONE derivation. The unavailable flag derives from the
 * project's status (D-211 ruling 7: derived here, never stored); the
 * changed flag is the assignment's own session-baseline hint; the
 * kind derives from the assignment's discriminated state plus the
 * instruction's empty facts:
 *
 *   - `main` on an instruction whose `text === null` is the EMPTY
 *     main — the `empty` arm with `variant: null` (MAIN-009/LIB-014);
 *   - a `variant` assignment whose named variant carries `text: ''`
 *     is the empty alternative — the `empty` arm with the name; an
 *     unknown name degrades to the plain alternative arm (the seed
 *     cannot produce it — the defensive arm);
 *   - a `custom` assignment splits by its mode: replace → `custom`,
 *     extend → `extend` with `base: null` when `Assignment.base` is
 *     absent (the main-variant base, the settled T-364 fallback).
 */
export function deriveCellState(
  assignment: Assignment,
  instruction: CellStateInstruction,
  project: Pick<Project, 'status'>,
): CellState {
  const unavailable = project.status === 'unavailable'
  const flags = { changed: assignment.dirty, unavailable }
  switch (assignment.state) {
    case 'none':
      return { kind: 'none', ...flags }
    case 'main':
      if (instruction.text === null) return { kind: 'empty', variant: null, ...flags }
      return { kind: 'main', ...flags }
    case 'variant': {
      const named = instruction.variants.find((candidate) => candidate.name === assignment.variant)
      if (named !== undefined && named.text === '') {
        return { kind: 'empty', variant: assignment.variant, ...flags }
      }
      return { kind: 'variant', variant: assignment.variant, ...flags }
    }
    case 'custom':
      if (assignment.mode === 'extend') {
        return { kind: 'extend', base: assignment.base ?? null, ...flags }
      }
      return { kind: 'custom', ...flags }
    default: {
      const exhaustive: never = assignment
      throw new Error(`unknown assignment state: ${String(exhaustive)}`)
    }
  }
}

/**
 * The state's screen-reader label — §11.2's column 3 (NFR-019: each
 * cell has a text label). The unavailable arm REPLACES the state
 * label (row 8's column-level claim names the cell); otherwise the
 * arm's key speaks (the alternative arm interpolates its variant
 * name). The changed flag appends row 7's suffix in EVERY case —
 * "the state's label, then changed" — including after the
 * unavailable replacement: the visible "(changed)" mark renders on
 * any changed cell (row 7 is a modifier), and the accessible name
 * must carry the same fact (the T-171 round-1 P2-1 parity pattern:
 * a sighted-only fact is an NFR-019 gap). MatrixCell composes the
 * full accessible name around it — "instruction — project: state"
 * (NFR-019).
 */
export function cellStateLabel(state: CellState, t: CellStateTranslate): string {
  let label: string
  if (state.unavailable) {
    label = t(UNAVAILABLE_KEY)
  } else {
    switch (state.kind) {
      case 'none':
        label = t(LABEL_KEYS.none)
        break
      case 'main':
        label = t(LABEL_KEYS.main)
        break
      case 'variant':
        label = t(LABEL_KEYS.variant, { variant: state.variant })
        break
      case 'custom':
        label = t(LABEL_KEYS.custom)
        break
      case 'extend':
        label = t(LABEL_KEYS.extend)
        break
      case 'empty':
        label = t(LABEL_KEYS.empty)
        break
    }
  }
  return state.changed ? `${label} ${t(CHANGED_SUFFIX_KEY)}` : label
}
