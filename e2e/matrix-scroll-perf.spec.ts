import { expect, test, type Page } from '@playwright/test'

// T-223 (spec §12.2, MAIN-010): the matrix scroll-performance gate on
// the L data set — "Matrix scrolling (set L): at least 50 frames per
// second; no more than 3000 matrix DOM nodes". The unit battery pins
// the DOM budget in happy-dom (MatrixGrid.spec.ts); this spec pins
// BOTH halves in the real browser (the §15.1 posture: Playwright
// against the Vite dev server with the mocked IPC backend) on the
// world the target names — set L, the served fixtures.
//
// THE WORLD (third server in playwright.config.ts, port 1422 — the
// two-server precedent is CI 46822674092/D-413): VITE_IPC_FIXTURES=l
// serves the §12.2 set L through the deterministic fixture generator
// (FIXTURE_PROFILE_L: 500 projects, 1000 instructions, 100 headings,
// 100 000 assignments; seed 143 — byte-stable across machines). The
// premise guards below reject a world that silently degraded to S or
// M: the served row count (aria-rowcount) and the active project
// columns (aria-colcount) must be L-scale, or the gates would
// green-light a world the target was never set for.
//
// THE FPS METRIC — the reading T-223 recorded (DECISIONS.md): the
// counted unit is the requestAnimationFrame tick at which the grid's
// scrollTop has MOVED since the previous tick — a frame in which the
// matrix's visible content actually advanced — over in-page
// performance.now() time between the first and last advancing tick.
// The scroll is DRIVEN IN-PAGE: a rAF loop steps the scroller's
// scrollTop by a fixed 12 px per frame until the travel target, so
// the measured rate is the page's own frame-production capacity under
// the virtualizer's real per-frame work (scroll event → window
// recompute → row patch). Two driver alternatives were measured and
// rejected in the reading: sequential page.mouse.wheel events are
// cadence-bound by the CDP round trip (~25 events/s on this machine —
// structurally below the 50 fps ceiling the gate certifies, so the
// number measures the driver, not the page), and burst-fired wheels
// coalesce (3 advancing frames for 14 400 px — that measures the
// compositor's scroll coalescing, not smoothness). The advance filter
// is what makes the metric falsifiable per rule 4: without the driver
// loop no tick advances, frames is 0 and the rate is 0 — a scroll-less
// mutation of this spec fails the sanity precondition before the gate
// even reads it.
//
// THE GATE FORM: hard asserts (the card's "Done when" is a gate), run
// after the headless stabilization this spec builds in — a warm-up
// scroll pass (JIT/styles/virtualizer steady state) and a bounded,
// deterministic world. If the gate proves flaky on loaded CI runners
// the fallback form (log-only) is an owner decision recorded in
// DECISIONS.md, not a quiet edit.
//
// The DOM budget counts the grid scroller's element subtree
// (`[role="grid"] *`) — the same scope as the unit battery's
// `grid.querySelectorAll('*')` oracle (the grid component's floating
// layer, dialogs and live region are siblings of the scroller, not
// descendants). Counted twice: at the initial rest position and at
// the far end of the body — the budget must hold wherever the window
// sits.

test.use({ baseURL: 'http://localhost:1422' })

/** The scroll-session sample the page-side rAF counter accumulates. */
type ScrollSample = {
  /** rAF ticks at which the grid's scrollTop moved. */
  frames: number
  /** In-page performance.now() stamp of the first advancing tick. */
  firstAdvanceMs: number | null
  /** In-page stamp of the last advancing tick (so far). */
  lastAdvanceMs: number
  /** Total px the grid's scrollTop traveled across advancing ticks. */
  advancedPx: number
}

declare global {
  interface Window {
    __scrollPerf?: ScrollSample
    /** The live counter loop's rAF handle — reinstalling cancels it. */
    __scrollPerfRaf?: number
  }
}

/** The driver's fixed step: 12 px per frame — at a healthy 60 fps
 * that is a natural ~720 px/s wheel-like scroll speed. */
const STEP_PX = 12
/** The measured pass's scroll travel (≈64 rows of set L). */
const TARGET_TRAVEL_PX = 1800
/** The warm-up pass's travel (unmeasured; settles the steady state). */
const WARMUP_TRAVEL_PX = 360
/** Poll cadence for the driver's completion (a slow page may take
 * tens of seconds for the travel; the poll waits it out). */
const POLL_MS = 500
const POLL_LIMIT = 120
/** Wait for trailing frames after the driver finishes. */
const SETTLE_MS = 400
/** Minimum advancing ticks for the rate to be a rate (a 1-frame
 * window defines no frames-per-second). */
const MIN_SAMPLE_FRAMES = 10
/** Slack between the driver's stop travel and the settled sample. */
const TRAVEL_SLACK_PX = 100

/** The §12.2 literals the gates assert. */
const MIN_FPS = 50
const MAX_MATRIX_NODES = 3000
/** The L-scale premise bounds (set S: 13 rows / 4 columns; set M:
 * ~205 rows / ~47 columns — neither can satisfy these). */
const MIN_L_ROW_COUNT = 1000
const MIN_L_COL_COUNT = 400

/** Installs a fresh rAF counter scoped to the grid's scrollTop. */
const installCounter = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const grid = document.querySelector('[role="grid"]')
    if (grid === null) throw new Error('the matrix grid is not mounted')
    // Cancel the previous counter loop before installing a fresh one:
    // the tick loop self-reschedules forever, and two live loops read
    // the same sample object — both increment `frames` and
    // `advancedPx` on the same animation frame, doubling the reported
    // rate (the round-1 review's P1: the warm-up's loop was still
    // alive under the measured pass's loop, so every fps this gate
    // printed was ~2× the page's real rate).
    if (window.__scrollPerfRaf !== undefined) cancelAnimationFrame(window.__scrollPerfRaf)
    let lastTop = grid.scrollTop
    window.__scrollPerf = { frames: 0, firstAdvanceMs: null, lastAdvanceMs: 0, advancedPx: 0 }
    const tick = (): void => {
      const sample = window.__scrollPerf
      if (sample !== undefined) {
        const top = grid.scrollTop
        if (top !== lastTop) {
          const now = performance.now()
          sample.frames++
          sample.firstAdvanceMs ??= now
          sample.lastAdvanceMs = now
          sample.advancedPx += Math.abs(top - lastTop)
          lastTop = top
        }
      }
      window.__scrollPerfRaf = requestAnimationFrame(tick)
    }
    window.__scrollPerfRaf = requestAnimationFrame(tick)
  })

/** Installs the in-page driver: a rAF loop stepping the scroller by
 * `stepPx` per frame until `travelPx`. */
const installDriver = (page: Page, travelPx: number, stepPx = STEP_PX): Promise<void> =>
  page.evaluate(
    ({ travel, step }) => {
      const grid = document.querySelector('[role="grid"]')
      if (grid === null) throw new Error('the matrix grid is not mounted')
      let stepped = 0
      const stepLoop = (): void => {
        const sample = window.__scrollPerf
        if (sample === undefined || stepped >= travel) return
        grid.scrollTop += step
        stepped += step
        requestAnimationFrame(stepLoop)
      }
      requestAnimationFrame(stepLoop)
    },
    { travel: travelPx, step: stepPx },
  )

/** Runs one unmeasured stepped pass (the warm-up). */
const steppedPass = async (page: Page, travelPx: number): Promise<void> => {
  await installCounter(page)
  await installDriver(page, travelPx)
  for (let i = 0; i < POLL_LIMIT; i++) {
    const advanced = await page.evaluate(() => window.__scrollPerf?.advancedPx ?? 0)
    if (advanced >= travelPx) break
    await page.waitForTimeout(POLL_MS)
  }
  await page.waitForTimeout(SETTLE_MS)
}

test('matrix scrolling on set L holds the §12.2 targets: >= 50 fps and <= 3000 matrix DOM nodes', async ({
  page,
}) => {
  test.setTimeout(180_000) // the L world boots ~100 000 fixtures in-browser
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/')

  const grid = page.locator('[role="grid"]')
  await expect(grid).toBeVisible({ timeout: 30_000 })

  // The premise guards: the served world is L-scale (see the header).
  const rowCount = await grid.getAttribute('aria-rowcount')
  const colCount = await grid.getAttribute('aria-colcount')
  expect(Number(rowCount)).toBeGreaterThanOrEqual(MIN_L_ROW_COUNT)
  expect(Number(colCount)).toBeGreaterThanOrEqual(MIN_L_COL_COUNT)

  // Wait for the STYLED grid (the matrix-grid.spec.ts lesson: the Vite
  // dev server injects css asynchronously and the geometry below is
  // meaningless on the unstyled first paint).
  const firstRow = page.locator('[role="grid"] .grid-body [role="row"]').first()
  await expect(firstRow).toBeVisible()
  await expect
    .poll(
      () =>
        firstRow.evaluate((el) => {
          const gridEl = el.closest('[role="grid"]')
          return (
            gridEl !== null &&
            gridEl.scrollHeight > gridEl.clientHeight &&
            getComputedStyle(el).position === 'absolute'
          )
        }),
      { timeout: 15_000 },
    )
    .toBe(true)

  // Warm-up (unmeasured): slides the virtual window into its steady
  // state so the measured pass rates scrolling, not first-touch work;
  // then back to the top — the measured pass starts at the rest
  // position the budget count below uses.
  await steppedPass(page, WARMUP_TRAVEL_PX)
  await grid.evaluate((el) => {
    el.scrollTop = 0
    el.dispatchEvent(new Event('scroll'))
  })
  await page.waitForTimeout(SETTLE_MS)

  // The measured pass: fresh counter, in-page stepped driver.
  await installCounter(page)
  await installDriver(page, TARGET_TRAVEL_PX)
  for (let i = 0; i < POLL_LIMIT; i++) {
    const advanced = await page.evaluate(() => window.__scrollPerf?.advancedPx ?? 0)
    if (advanced >= TARGET_TRAVEL_PX) break
    await page.waitForTimeout(POLL_MS)
  }
  await page.waitForTimeout(SETTLE_MS)
  const sample = await page.evaluate(
    () =>
      window.__scrollPerf ?? { frames: 0, firstAdvanceMs: null, lastAdvanceMs: 0, advancedPx: 0 },
  )
  const elapsedMs = sample.lastAdvanceMs - (sample.firstAdvanceMs ?? sample.lastAdvanceMs)
  const fps = elapsedMs > 0 ? (sample.frames * 1000) / elapsedMs : 0
  // The measurement report (the baseline record lives in DECISIONS.md).
  console.log(
    `[matrix-scroll-perf] scroll-progress frames: ${sample.frames}, ` +
      `travel: ${sample.advancedPx.toFixed(0)} px, window: ${elapsedMs.toFixed(0)} ms, ` +
      `rate: ${fps.toFixed(1)} fps`,
  )

  // Sanity preconditions — a broken session must fail loudly, not
  // slide under the gate with a degenerate number.
  expect(sample.advancedPx).toBeGreaterThanOrEqual(TARGET_TRAVEL_PX - TRAVEL_SLACK_PX)
  expect(sample.frames).toBeGreaterThanOrEqual(MIN_SAMPLE_FRAMES)
  expect(elapsedMs).toBeGreaterThan(0)

  // Gate 1 — the §12.2 scroll target.
  expect(fps).toBeGreaterThanOrEqual(MIN_FPS)

  // Gate 2a — the DOM budget at the rest position (back at the top:
  // the same window the world boots into). The premise guard first
  // (the D-483 blindness lesson, mirrored from the unit battery): the
  // rest window MUST carry chips — a served-labels regression would
  // otherwise green this gate on a chip-free world.
  await grid.evaluate((el) => {
    el.scrollTop = 0
    el.dispatchEvent(new Event('scroll'))
  })
  await page.waitForTimeout(SETTLE_MS)
  const restChips = await page.locator('[role="grid"] .grid-body .proj-chip').count()
  expect(restChips).toBeGreaterThan(0)
  const nodesAtRest = await page.locator('[role="grid"] *').count()
  expect(nodesAtRest).toBeLessThanOrEqual(MAX_MATRIX_NODES)

  // Gate 2b — the budget at the far end: the window must stay
  // window-sized wherever the scroll sits (the unit battery's far-end
  // posture, in the real browser).
  await grid.evaluate((el) => {
    el.scrollTop = el.scrollHeight
    el.dispatchEvent(new Event('scroll'))
  })
  await page.waitForTimeout(SETTLE_MS)
  const nodesAtFarEnd = await page.locator('[role="grid"] *').count()
  expect(nodesAtFarEnd).toBeLessThanOrEqual(MAX_MATRIX_NODES)
})
