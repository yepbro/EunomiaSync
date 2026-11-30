import { expect, test } from '@playwright/test'

// Spec §15.1 (D-007/D-108): e2e drives the UI against the Vite dev server
// with a MOCKED IPC backend — playwright.config.ts passes VITE_IPC_MOCK to
// the server, so this suite always runs on the mock layer (T-141).
test('app shell renders', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveTitle('EunomiaSync')
  // The window's level-1 heading is visually hidden (T-363): the
  // accessible name of the window; the visible brand is the toolbar's.
  const heading = page.getByRole('heading', { level: 1 })
  await expect(heading).toBeAttached()
  await expect(heading).toHaveText('EunomiaSync')
  await expect(page.locator('header.toolbar')).toBeVisible()
  await expect(page.locator('footer.syncbar')).toBeVisible()
})

// The split reality since T-199 (D-339): the shell's MATRIX data
// surface still renders on the DEV seed (src/dev/seed) — the project
// filter carries the seed's tracked projects until the real-data
// conversion wires `projects_list` in (App.vue's skeleton note). The
// sync panel is NOT seed-fed anymore: it reads the sync store over
// the mocked IPC, and the mock's fresh world (set S — pinned by
// playwright.config's webServer env, so an ambient VITE_IPC_FIXTURES
// cannot move the pins' world; a locally reused dev server keeps the
// world it was started with) is a COLD START: no run memory
// (`sync_status` answers `last_success_finished_at: null` — the
// documented stand-in limit, pinned in the mock commands spec) and a
// clean world with no dirty rows. The panel's honest facts for that
// world (D-339 reading 3): the counter pill's zero form with the raw
// badge, and NO stamp slot at all — a stamp before the first success
// would claim a run that never happened.
test('the shell renders its seed content beside the live sync panel (mock cold start)', async ({
  page,
}) => {
  await page.goto('/')
  const options = page.locator('select.filter option')
  await expect(options).toHaveCount(9) // "All projects" + the seed's 8
  await expect(options.filter({ hasText: 'EunomiaSync' }).first()).toBeAttached()
  // The counter FIRST: the pill renders only once the store's load
  // has settled, so this wait is what makes the stamp-absence pin
  // below mean the honest cold start, not the pre-load skeleton.
  await expect(page.locator('.sync-counter')).toContainText('no projects with unsynced changes')
  await expect(page.locator('.sync-counter .badge')).toHaveText('0')
  await expect(page.locator('.sync-last')).toHaveCount(0)
})

// UI-021 (T-145): the theme follows the OS setting and switches LIVE —
// a real browser, the real compiled CSS and the real matchMedia. The
// attribute assertions tie the painted colors to the JS bridge (the CSS
// fallback alone would also paint correctly with the bridge dead); the
// unit suite owns the bridge logic, this closes the loop to pixels.
test('the theme follows the OS color scheme and switches without a reload (T-145)', async ({
  page,
}) => {
  const shell = page.locator('main')
  const html = page.locator('html')
  const backgroundOf = () => shell.evaluate((el) => getComputedStyle(el).backgroundColor)

  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/')
  await expect(shell).toBeVisible()
  await expect(html).toHaveAttribute('data-theme', 'light')
  await expect.poll(backgroundOf).toBe('rgb(238, 242, 247)') // --page (light)

  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(html).toHaveAttribute('data-theme', 'dark')
  await expect.poll(backgroundOf).toBe('rgb(11, 18, 32)') // --page (dark)

  await page.emulateMedia({ colorScheme: 'light' })
  await expect(html).toHaveAttribute('data-theme', 'light')
  await expect.poll(backgroundOf).toBe('rgb(238, 242, 247)')
})

// The pre-JS paint (T-145 round-1 P2-1): with every script blocked, a
// dark OS still paints dark — the media-query fallback in theme.css,
// no bridge involved. The html background (the :root canvas) is the
// observable: no app has mounted, so there is no <main> to read.
test('a dark OS paints dark before any JavaScript runs (CSS fallback)', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.route('**/*.js', (route) => route.abort())
  await page.goto('/')
  const background = await page.evaluate(
    () => getComputedStyle(document.documentElement).backgroundColor,
  )
  expect(background).toBe('rgb(11, 18, 32)') // --page (dark)
})
