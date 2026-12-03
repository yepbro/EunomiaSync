import { expect, test, type Page } from '@playwright/test'

// T-169 (review round 1, P2-4): the unit suite runs WITHOUT layout —
// happy-dom reports no geometry, so the grid's real layout facts (the
// absolute row windows inside the scroll container, the sticky header
// above them, the pinned corner cells at the scroller's left edge,
// the header's own opaque background) are invisible to every
// attribute/count assertion there. The round-1 review measured the
// running app and found exactly such defects shipped green; this
// spec measures the live grid in Chromium (the mock-backed Vite
// server per §15.1) so the next layout regression cannot.
//
// The WORLD is set M (the second webServer in playwright.config, port
// 1421 — D-413): since T-444/D-403 the grid's first column adopts
// the SERVED tree, and the S world serves 12 visible rows — 336 px of
// content, which the content-sized grid (flex: 0 1 auto inside the
// 600 px-floored app column) fits at every viewport, so its scroll
// facts below could never go green there (CI 46822674092's red). Set
// M restores the premise this spec was written on: 220 rows served
// (200 instructions + 20 headings), 15 instructions hidden — 205
// visible rows, 5740 px of spacer against the ~695 px window — the
// DEV seed's 33 rows held the same role pre-T-444. The columns are
// the served ACTIVE set since T-511 (D-453) — two under S, 45 under
// M (§12.2's 50 less the 5 archived behind the include flag) — so
// the M world's content width overflows the 1280 viewport by a wider
// margin than the seed's 8 columns ever did, which is what the
// corner assertion below needs.
//
// The assertions ride the scroll mechanics, not the data volume: M
// guarantees the overflow, and every check below pins WHICH box
// scrolls and which stays pinned.

test.use({ baseURL: 'http://localhost:1421' })

const rectOf = (
  page: Page,
  selector: string,
): Promise<{
  top: number
  left: number
  bottom: number
  right: number
}> =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => {
      const r = el.getBoundingClientRect()
      return { top: r.top, left: r.left, bottom: r.bottom, right: r.right }
    })

test('the matrix grid lays out: rows scroll inside the grid under a sticky, opaque header', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/')
  const grid = page.locator('[role="grid"]')
  await expect(grid).toBeVisible()
  const firstRow = page.locator('.grid-body [role="row"]').first()
  await expect(firstRow).toBeVisible()
  // Wait for the STYLED grid: the Vite dev server injects the css
  // asynchronously, and the geometry below is meaningless on the
  // unstyled first paint (the round-1 P1-1 symptom is exactly the
  // unstyled layout). Gate on the styled state itself.
  await expect
    .poll(() =>
      firstRow.evaluate((el) => {
        const gridEl = el.closest('[role="grid"]') as HTMLElement | null
        return (
          getComputedStyle(el).position === 'absolute' &&
          (el.offsetParent?.className ?? '').includes('grid-body') &&
          gridEl !== null &&
          gridEl.scrollHeight > gridEl.clientHeight
        )
      }),
    )
    .toBe(true)

  // P1-1: the absolute rows resolve against the grid (the spacer is
  // their containing block) — the first row's box starts INSIDE the
  // grid's box, not at the page origin over the toolbar. (The row's
  // RIGHT edge legitimately overflows the viewport: the row spans the
  // full content width — it IS the horizontal scroll content.)
  const gridRect = await rectOf(page, '[role="grid"]')
  const rowRect = await rectOf(page, '.grid-body [role="row"]')
  expect(rowRect.top).toBeGreaterThanOrEqual(gridRect.top)
  expect(rowRect.left).toBeGreaterThanOrEqual(gridRect.left)

  // P1-1's scroll half, in two deterministic facts:
  // (a) the rows' offsetParent is the body spacer — the spacer is
  //     their containing block (the P1-1 defect had BODY there, with
  //     the rows painted at page coordinates over the toolbar);
  // (b) a one-row scroll moves a still-rendered row's viewport top by
  //     the scroll delta (a wrong containing block pins the rows to
  //     the page while only the empty spacer scrolls).
  const offsetParentClass = await firstRow.evaluate((el) => el.offsetParent?.className ?? '(null)')
  expect(offsetParentClass).toContain('grid-body')
  const stableTop = await rectOf(page, '.grid-body [role="row"][aria-rowindex="4"]')
  await grid.evaluate((el) => {
    el.scrollTop = 28
    el.dispatchEvent(new Event('scroll'))
  })
  const stableTopAfter = await rectOf(page, '.grid-body [role="row"][aria-rowindex="4"]')
  expect(stableTopAfter.top - stableTop.top).toBeLessThanOrEqual(-20)

  // P2-3: the header row's height comes from its two-line project
  // headers (the P2-3 defect had them absolute — contributing no
  // height — so the row collapsed to the corner pair's 31px and the
  // status sub-line bled ~12px into the first data row). The header
  // row must be at least as tall as a project header's own content;
  // comparing heights keeps the check independent of which rows the
  // window happens to render.
  const headRowHeight = await page
    .locator('.grid-headrow')
    .evaluate((el) => el.getBoundingClientRect().height)
  const projHeaderContent = await page
    .locator('.grid-head .c-proj')
    .first()
    .evaluate((el) => el.scrollHeight)
  expect(headRowHeight + 1).toBeGreaterThanOrEqual(projHeaderContent)
  expect(projHeaderContent).toBeGreaterThan(35) // the two-line content itself

  // P2-2's corner half: at a horizontal scroll the sticky corner
  // header stays at the scroller's left edge and carries an opaque
  // background — the sliding project headers must disappear under it.
  // (The full-width row's background past one viewport of travel is a
  // css-source-pin fact, not measured here: the M world's 3049-px
  // content does scroll past a viewport now, but this spec pins the
  // corner's stickiness and opacity — the row background's far edge
  // stays pinned at the css source.)
  await grid.evaluate((el) => {
    el.scrollLeft = 150
    el.dispatchEvent(new Event('scroll'))
  })
  const corner = await rectOf(page, '.grid-head .c-check')
  const gridLeft = (await rectOf(page, '[role="grid"]')).left
  expect(Math.abs(corner.left - gridLeft)).toBeLessThan(2)
  const cornerBackground = await page
    .locator('.grid-head .c-check')
    .evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(cornerBackground).not.toBe('rgba(0, 0, 0, 0)')
  expect(cornerBackground).not.toBe('transparent')
})
