import { expect, test, type Page } from '@playwright/test'

// Spec §15.4 DoD 8 — "Button visible when scrolling, announced resting
// state while running (dim + spinner)" (MAIN-025/MAIN-030/MAIN-026) —
// as its E2E check pin names it: Playwright against the Vite dev
// server with a mocked IPC backend (D-007).
//
// The two facts live in two worlds, each giving its fact the overflow
// or the run it needs:
//
// - The RESTING-STATE half rides set S (the default world, port 1420):
//   the mock run resolves inside microtasks (the smoke suite's recorded
//   fact), so the run's dim and spinner are too transient to paint — a
//   pre-installed MutationObserver records them AS THEY MUTATE (the
//   smoke spec's MAIN-027 idiom, extended with the two DoD-8 facts the
//   smoke pins don't carry): at the moment the button's `aria-disabled`
//   attribute appears, the dim class is on the same element; at the
//   moment the progress region un-hides, the spinner element is inside
//   it. Each half is falsifiable on its own: a mutant dropping the dim
//   binding reddens the dim record alone, a mutant removing the
//   spinner reddens the spinner record alone, a mutant dropping the
//   announced state reddens the start record alone.
// - The SCROLL half rides set M (the second webServer, port 1421 — the
//   matrix-grid spec's recorded world): the S world's 12 rows fit the
//   window at every viewport (336 px of content), so its scroll
//   premise could never go green there; set M's 205 visible rows
//   overflow at the pinned viewport, and the sync panel is `flex: none`
//   OUTSIDE the grid's scroll container (base.css .app column) — the
//   Run sync button's box must hold exactly still while the table
//   scrolls and stay inside the viewport at the UI-001 minimum window
//   too.

/** Removes the dev gallery (dev-server chrome overlapping the footer). */
async function removeDevGallery(page: Page): Promise<void> {
  const devGallery = page.locator('.dev-gallery')
  await devGallery.waitFor({ state: 'attached' })
  await devGallery.evaluate((element) => element.remove())
}

declare global {
  interface Window {
    /** The DoD-8 record the resting-state observer installs. */
    restingRecord?: {
      buttonStarted: boolean
      dimOnStart: boolean
      spinnerLive: boolean
      buttonReturned: boolean
    }
  }
}

test('while the run is live the button rests announced — dim beside the announcement and the spinner in the live region (DoD 8, MAIN-030)', async ({
  page,
}) => {
  await page.goto('/')
  await removeDevGallery(page)
  await expect(page.locator('.sync-counter')).toContainText('no projects with unsynced changes')

  // The record: each half keyed on its own target, read at the flip's
  // own moment (the smoke idiom's record-what-mutates posture — the
  // whole run settles inside microtasks and paints nothing).
  await page.evaluate(() => {
    const record: NonNullable<Window['restingRecord']> = {
      buttonStarted: false,
      dimOnStart: false,
      spinnerLive: false,
      buttonReturned: false,
    }
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        const { attributeName, oldValue, target } = mutation
        if (!(target instanceof HTMLElement)) continue
        if (attributeName === 'aria-disabled' && target.matches('footer.syncbar .btn-primary')) {
          const value = target.getAttribute('aria-disabled')
          if (oldValue === null) {
            // The ANNOUNCED state, not merely the attribute's arrival:
            // the value must be the "true" an AT reads as the resting
            // state — a mutant rendering "false" during the run fails
            // here, not just at the record's presence.
            record.buttonStarted = value === 'true'
            // The dim renders the announced state (the resting visual):
            // read at the same batch the attribute arrived in — the
            // class and the attribute are one reactive flag's patch.
            record.dimOnStart = target.classList.contains('sync-run-resting')
          } else {
            record.buttonReturned = true
          }
        }
        if (attributeName === 'hidden' && target.matches('.sync-progress')) {
          if (oldValue !== null) {
            // The region un-hid: the spinner is the region's
            // decorative animation (UI-022) — present while the run
            // holds the flag.
            record.spinnerLive = target.querySelector('.sync-spinner') !== null
          }
        }
      }
    })
    const footer = document.querySelector('footer.syncbar')
    if (footer !== null) {
      observer.observe(footer, {
        subtree: true,
        attributes: true,
        attributeFilter: ['aria-disabled', 'hidden'],
        attributeOldValue: true,
      })
      Object.assign(window, { restingRecord: record })
    }
  })

  await page.locator('footer.syncbar').getByRole('button', { name: 'Run sync' }).click()

  // The settled gate first (the run's answer folded, the world rested).
  await expect(page.locator('.sync-last')).toBeVisible()
  await expect(
    page.locator('footer.syncbar').getByRole('button', { name: 'Run sync' }),
  ).toBeEnabled()
  await expect(page.locator('.sync-progress')).toBeHidden()

  // The recorded run-window facts, each its own oracle.
  const record = await page.evaluate(() => window.restingRecord)
  expect(record?.buttonStarted, 'the run went live announced (aria-disabled appeared)').toBe(true)
  expect(record?.dimOnStart, 'the resting dim class rode the same flag as the announcement').toBe(
    true,
  )
  expect(record?.spinnerLive, 'the spinner was in the live region while the run ticked').toBe(true)
  expect(record?.buttonReturned, 'the run returned the button').toBe(true)
})

test.describe('the scroll-visibility half (the M world, port 1421)', () => {
  test.use({ baseURL: 'http://localhost:1421' })

  /** The grid-scroll gate of the matrix-grid spec (the styled overflow). */
  async function waitForScrollableGrid(page: Page): Promise<void> {
    const firstRow = page.locator('.grid-body [role="row"]').first()
    await expect(firstRow).toBeVisible()
    await expect
      .poll(() =>
        firstRow.evaluate((el) => {
          const gridEl = el.closest('[role="grid"]') as HTMLElement | null
          return gridEl !== null && gridEl.scrollHeight > gridEl.clientHeight
        }),
      )
      .toBe(true)
  }

  test('the Run sync button holds its place and stays visible at any scroll position and at the minimum window (DoD 8, MAIN-025)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/')
    await waitForScrollableGrid(page)
    const button = page.locator('footer.syncbar').getByRole('button', { name: 'Run sync' })
    await expect(button).toBeVisible()

    /** The box inside the given viewport's bounds — fully, every edge. */
    const inViewport = (
      box: { x: number; y: number; width: number; height: number },
      width: number,
      height: number,
    ): boolean =>
      box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height

    const boxOf = async () => {
      const box = await button.boundingBox()
      if (box === null) throw new Error('the Run sync button has no box')
      return box
    }

    const before = await boxOf()
    expect(inViewport(before, 1280, 800), 'the button starts inside the viewport').toBe(true)

    // Scroll the TABLE to its far end: the panel is outside the scroll
    // container, so the button's box must hold exactly still (pinned,
    // not scrolling with the content) and stay fully visible.
    const grid = page.locator('[role="grid"]')
    await grid.evaluate((el) => {
      el.scrollTop = el.scrollHeight
      el.dispatchEvent(new Event('scroll'))
    })
    const scrolled = await boxOf()
    expect(scrolled.y, 'the vertical scroll of the table does not move the button').toBeCloseTo(
      before.y,
      0,
    )
    expect(scrolled.x, 'the scroll does not shift the button sideways').toBeCloseTo(before.x, 0)
    expect(inViewport(scrolled, 1280, 800), 'the button stays visible while scrolled').toBe(true)

    // The minimum window (UI-001: 960×600): the grid window shrinks,
    // the overflow grows — the panel keeps its place at the smallest
    // legal size too.
    await page.setViewportSize({ width: 960, height: 600 })
    await waitForScrollableGrid(page)
    await grid.evaluate((el) => {
      el.scrollTop = 0
      el.dispatchEvent(new Event('scroll'))
    })
    const atMinTop = await boxOf()
    expect(inViewport(atMinTop, 960, 600), 'the button is visible at the minimum window').toBe(true)
    await grid.evaluate((el) => {
      el.scrollTop = el.scrollHeight
      el.dispatchEvent(new Event('scroll'))
    })
    const atMinScrolled = await boxOf()
    expect(atMinScrolled.y).toBeCloseTo(atMinTop.y, 0)
    expect(
      inViewport(atMinScrolled, 960, 600),
      'the scrolled minimum window keeps the button visible',
    ).toBe(true)
    await expect(button).toBeEnabled()
  })
})
