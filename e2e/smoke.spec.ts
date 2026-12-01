import { expect, test } from '@playwright/test'

declare global {
  interface Window {
    /** The run-flip record the completion observer installs (the MAIN-027 test). */
    runFlip?: { started: boolean; returned: boolean }
  }
}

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

/**
 * The MAIN-027 stamp's display FORM through src/date's `formatDateTime`
 * (the store passes no options, so the browser's own system locale and
 * zone format the label — UI-020's "local time and time zone"): a short
 * month, the day, the year, a clock time with seconds, the AM/PM marker
 * and the explicit `GMT±hh:mm` offset — `Dec 1, 2026, 10:15:30 AM
 * GMT-08:00`'s shape. This is a form pin, not a timestamp: the run's
 * instant is the wall clock, so any date, time and zone half matches,
 * while what must never render fails — the raw DB-002 wire string
 * (`2026-11-30T18:00:00.123Z`), a zone-less time, a lost component.
 * The suite's en posture is ambient (the vue-i18n catalog is pinned to
 * 'en'; the Playwright context's Intl default is en-US), the same one
 * every English-text pin here already rides.
 */
const MAIN_027_STAMP_FORM =
  /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}, \d{4}, \d{1,2}:\d{2}:\d{2} (AM|PM) GMT[+-]\d{2}:\d{2}$/

// MAIN-027's positive branch (T-446): the stamp AFTER a successful run —
// the cold-start pin above holds the no-stamp half, this test drives the
// run itself. The panel's Run sync button is the ONE run entry (the
// store's optimistic start, MAIN-030): the mock `sync_run` walks set S's
// active rows (all available, nothing dirty — every verdict `written`,
// the run verdict `success`), and the store folds the answer's
// `finished_at` into the display stamp through src/date. The pin rides
// the FORM (the regex above), never a fixed timestamp.
//
// Isolation: the run warms only THIS page's world. The mock's in-memory
// state is browser-realm state (src/ipc/index.ts wires the mock layer at
// module load; the state lives in the page's JS realm), and Playwright
// gives every test a fresh context, so each test re-seeds set S cold
// whatever the file order — the run cannot leak into another test's
// world, and the cold-start pins above keep their facts in any order.
test('a successful run installs the formatted last-sync stamp (MAIN-027)', async ({ page }) => {
  await page.goto('/')
  // Settled load FIRST (the cold-start pin's order): the counter renders
  // only once the store's load has settled, so the stamp below means the
  // run's fact, not the pre-load skeleton — and the zero counter is the
  // run's precondition (set S has nothing dirty to clean).
  await expect(page.locator('.sync-counter')).toContainText('no projects with unsynced changes')
  await expect(page.locator('.sync-counter .badge')).toHaveText('0')
  // And no stamp slot before the run — the cold-start contract's fact,
  // re-stated on this page so the test proves the APPEARANCE, not a
  // pre-existing slot.
  await expect(page.locator('.sync-last')).toHaveCount(0)

  const runButton = page.getByRole('button', { name: 'Run sync' })
  const progress = page.locator('.sync-progress')
  // The progress region's accessibility contract (MAIN-030): a polite
  // live region while the run ticks. The mock's run stand-in emits no
  // `sync://progress` events (its write tail is two microtask yields),
  // so the "k of N" text waits for facts the mock never serves — the
  // region shows the animation alone; the k-of-N rendering belongs to
  // the unit suite's driven events, this pin holds the region's shape.
  await expect(progress).toHaveAttribute('aria-live', 'polite')
  // The DEV-only screen gallery (T-363) is dev-server chrome, not app
  // UI: its fixed launcher sits at the window's bottom-left, exactly
  // over the footer's Run sync button, and intercepts the pointer
  // (the first shell-driving click here — the recorded pattern for
  // the next one). Removal, not a forced click: the click must land
  // on the button itself (MAIN-024's control). The gallery is an
  // async component (App.vue's DEV-guarded defineAsyncComponent), so
  // the removal WAITS for the launcher to attach first — an immediate
  // remove runs ahead of the mount and silently misses it.
  const devGallery = page.locator('.dev-gallery')
  await devGallery.waitFor({ state: 'attached' })
  await devGallery.evaluate((element) => element.remove())
  // The run-completion record (MAIN-030): the store's optimistic flip
  // is too transient to paint — the whole run resolves inside
  // microtasks, so post-click assertions would read the pre-click DOM
  // (already enabled, already hidden) and pass vacuously (round-1 P2).
  // A pre-installed observer RECORDS the flip instead, from the
  // mutation records themselves (attributeOldValue — batching-proof):
  // `started` — the disabled state was entered (the optimistic start);
  // `returned` — it was left (the store reconciles the flag on every
  // exit). Each half is falsifiable: a run that never went live
  // records no start; a wedged run records no return.
  await page.evaluate(() => {
    const record: NonNullable<Window['runFlip']> = { started: false, returned: false }
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        const { attributeName, oldValue, target } = mutation
        if (!(target instanceof HTMLElement)) continue
        // The button's disable (the optimistic start) and its leave
        // (the answer's reconciliation); old null = the attribute was
        // absent before the change.
        if (attributeName === 'disabled' && target.matches('footer.syncbar .btn-primary')) {
          if (oldValue === null) record.started = true
          else record.returned = true
        }
        // The progress region's hidden flips mirror the same flag.
        if (attributeName === 'hidden' && target.matches('.sync-progress')) {
          if (oldValue !== null) record.started = true
          else record.returned = true
        }
      }
    })
    const footer = document.querySelector('footer.syncbar')
    if (footer !== null) {
      observer.observe(footer, {
        subtree: true,
        attributes: true,
        attributeFilter: ['disabled', 'hidden'],
        attributeOldValue: true,
      })
      Object.assign(window, { runFlip: record })
    }
  })
  await runButton.click()

  // The stamp (MAIN-027, §9.4 phase 4 step 4): the success arm renders
  // the label plus the formatted time in the pinned form — the store
  // folds the answer's `finished_at` directly, and the post-run refresh
  // re-serves the same instant (the mock moved `lastSyncSuccessAt` to
  // the same stamp), so the label cannot flicker to a different text.
  // This is the settled gate: the slot renders only once the run's
  // answer has folded into the store.
  const stamp = page.locator('.sync-last')
  await expect(stamp).toBeVisible()
  await expect(stamp).toContainText('Last successful sync:')
  await expect(stamp.locator('strong')).toHaveText(MAIN_027_STAMP_FORM)
  // The recorded completion facts (the observer above — the record is
  // complete once the answer has folded): the run went live AND came
  // back — the button's return to enabled is real, not the pre-click
  // state.
  const flip = await page.evaluate(() => window.runFlip)
  expect(flip?.started, 'the run went live (the optimistic flip entered the disabled state)').toBe(
    true,
  )
  expect(flip?.returned, 'the run returned (the flag reconciled on the answer)').toBe(true)
  // The steady state after a completed run: the button free, the
  // region hidden — the same facts the record asserts, read at rest.
  await expect(runButton).toBeEnabled()
  await expect(progress).toBeHidden()
  // The post-run refresh's settled fact: the world stays zero-dirty
  // (the run had nothing to clean) — the counter re-renders beside the
  // stamp, the panel's honest pair after one successful run.
  await expect(page.locator('.sync-counter')).toContainText('no projects with unsynced changes')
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
