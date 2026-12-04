/*
 * The virtualized matrix grid's layout constants (T-169, MAIN-010,
 * §12.2): the single source of the geometry the grid's DOM inline
 * styles and the two virtualizers share. The three column widths
 * mirror the theme tokens in src/styles/base.css (`--w-check`,
 * `--w-name`, `--w-proj`) — plain numbers here, because the inline
 * positioning styles (the absolute column cells, the row widths) need
 * them as JS values; the values are PINNED to the tokens by a test
 * (MatrixGrid.spec.ts reads base.css), so a token change that skips
 * this module reddens instead of silently misaligning the grid.
 *
 * The row height is the MAIN-010 floor: "height of row no less than
 * 28 px" — the grid renders every row at exactly the floor (uniform
 * heights, so `estimateSize` is the truth and no per-row measurement
 * exists at all: total sizes are plain arithmetic, and the
 * virtualizers only pick the visible window).
 *
 * The overscan values are the §12.2 DOM-budget levers: the matrix
 * holds ≤ 3000 DOM nodes on the L set at the app's reference window
 * (1280×800, tauri.conf.json) — the budget test measures the real
 * count; these constants are what keeps it under the target with
 * headroom, so treat a widening as a budget decision, not a tuning
 * tweak.
 */

/** The leading checkbox column's width (base.css `--w-check`). */
export const CHECK_W = 40

/** The instruction-name column's width (base.css `--w-name`). */
export const NAME_W = 300

/** One project column's width (base.css `--w-proj`). */
export const PROJ_W = 150

/** The pinned first columns' combined width — the horizontal
 *  `scrollMargin` of the column virtualizer: its item 0 sits at
 *  content x = PINNED_W, because the two sticky in-flow cells occupy
 *  that strip of every row. */
export const PINNED_W = CHECK_W + NAME_W

/** The row height (MAIN-010's 28 px floor, rendered exactly). */
export const ROW_H = 28

/** Rows rendered beyond the visible window (above and below). */
export const OVERSCAN_ROWS = 3

/** Project columns rendered beyond the visible window (left and
 *  right of it). */
export const OVERSCAN_COLS = 1

/**
 * The unmeasured container's conservative window. Until the scroll
 * element reports a non-zero viewport (the ResizeObserver/measure
 * path — and in component tests, which run without real layout), the
 * grid cannot know which rows are on screen; it renders this bounded
 * top window instead of nothing (the bare-mounted frames of the
 * component specs and the DEV gallery must still show their rows) or
 * of everything (a detached container would mount the whole matrix).
 * Production measures synchronously on mount, so the window shows at
 * most for one frame.
 */
export const FALLBACK_ROWS = 50
export const FALLBACK_COLS = 20

/** Content x of project column `i` (the absolute-positioned cells). */
export const colX = (index: number): number => PINNED_W + index * PROJ_W

/** The full scrollable width of the grid (rows and header row). */
export const totalWidth = (projectCount: number): number => PINNED_W + projectCount * PROJ_W

/** The full scrollable height of the body (uniform rows). */
export const totalHeight = (rowCount: number): number => rowCount * ROW_H

// --- The project chips' clip-window (T-557, D-487; §12.2 DOM budget).
//
// The facts strip is a non-scrollable clip (`overflow: hidden`, no
// wrap — matrix-rows.css): its visible chips are exactly a PREFIX of
// the served order. The renderer windows the served labels to that
// prefix; the served fact itself stays the full assignment set (the
// owner ruling takes full delivery — no cap, no counter). The
// omission guarantee: the per-char advance estimate is a strict
// floor (CHIP_CHAR_W), so each chip's estimated width is at or above
// its real width — a chip the window drops has a real left edge at
// or beyond the ceiling, and the real strip is narrower still. An
// extra rendered chip is clipped by the real strip and invisible;
// a missed VISIBLE chip would be a rendering lie, and the floor
// keeps the lie unreachable.
//
// The constants mirror the chip's box in matrix-rows.css and are
// pinned to it by a source pin (MatrixGrid.spec.ts reads the
// stylesheets), the base.css-token precedent.

/** The chip's horizontal chrome: inline padding (4 + 6 px), the two
 *  1 px borders and the 3 px gap between the dot and the label. */
export const CHIP_PAD_W = 10
export const CHIP_BORDER_W = 2
export const CHIP_GAP_W = 3
/** The colored dot's diameter (css inline-size 8 px). */
export const CHIP_DOT_W = 8
/** The per-character advance the width estimate uses — a STRICT FLOOR
 *  on the real advance: every visible glyph of the system-ui sans
 *  stack at the chip's 10.5 px font (the narrowest — i, j, l, I,
 *  punctuation — run ~2.6–3.5 px) advances at least 2.5 px, so each
 *  chip's estimate is at or above its real rendered width and the
 *  cumulative estimate error is ≤ 0. That is what makes an omission
 *  unreachable by construction: a chip the window drops has an
 *  estimated left edge at or beyond the ceiling, hence a REAL left
 *  edge at or beyond the ceiling — and the real strip is narrower
 *  than the ceiling still (the buffer, CHIP_STRIP_W below). The
 *  floor is a font-metric assumption; the chip font is pinned at the
 *  source (MatrixGrid.spec.ts), and a font-stack change re-opens the
 *  question knowingly. */
export const CHIP_CHAR_W = 2.5

/** The estimated rendered width of one chip: the chrome plus the
 *  per-character advance of its visible short label (DB-042 bounds
 *  the label at 1–6 characters in honest worlds). */
export const chipWidth = (label: string): number =>
  CHIP_PAD_W + CHIP_BORDER_W + CHIP_GAP_W + CHIP_DOT_W + label.length * CHIP_CHAR_W

/** The facts strip's clip-window ceiling: the name cell's content
 *  width (NAME_W less its inline padding and border) less the four
 *  24 px action buttons that always precede the facts. The omission
 *  guarantee is the per-char FLOOR (CHIP_CHAR_W: the estimate is a
 *  lower bound, so a dropped chip's real left edge is at or beyond
 *  the ceiling); the ignored siblings (the flex gaps, the name, the
 *  variant chip, the dates) add slack on top — the real strip is
 *  narrower than the ceiling still, so a boundary chip renders with
 *  its right edge clipping, exactly the pixel the old markup wasted.
 *  The ceiling's derivation inputs are pinned at the source
 *  (MatrixGrid.spec.ts: the cell padding, the name-cell border, the
 *  button rules, the name-wrap gap) and the mounted row's four
 *  buttons are DOM-pinned (MatrixTreeRows.spec.ts) — a layout change
 *  that moves the ceiling reddens there. */
export const CHIP_STRIP_W = NAME_W - 2 * 10 - 1 - 4 * 24

/**
 * The strip's clip-window over the served labels: the maximal prefix
 * whose estimated left edge falls inside `width` (a chip starting
 * inside the strip is at least partly visible — its right edge may
 * clip, and rendering it costs only the pixel the old markup wasted).
 * One linear pass that stops at the first out-of-window chip — the
 * per-row cost is the window's, never the assignment count's (rule
 * 6). A `width` of 0 or less yields the honest empty window. The
 * element type is structural — anything carrying the visible short
 * `label` (the matrix rows' `MatrixProjectChip`) windows as-is.
 */
export const chipWindow = <T extends { readonly label: string }>(
  labels: readonly T[],
  width: number = CHIP_STRIP_W,
): readonly T[] => {
  const out: T[] = []
  let x = 0
  for (const chip of labels) {
    if (x >= width) break
    out.push(chip)
    x += chipWidth(chip.label)
  }
  return out
}
