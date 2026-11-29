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
