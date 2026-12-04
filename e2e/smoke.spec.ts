import { expect, test } from '@playwright/test'

declare global {
  interface Window {
    /**
     * The run-flip record the completion observer installs (the
     * MAIN-027 test). The two halves are EXCLUSIVE per target (the
     * round-1 P3-1 split, made target-exclusive by the round-2 P3-2
     * fix): `buttonStarted`/`buttonReturned` key on the Run sync
     * button's `aria-disabled` flips alone, `started`/`returned` on
     * the progress region's `hidden` flips alone — each half's
     * assertions read a mutant's own death, not the sibling's.
     */
    runFlip?: {
      started: boolean
      returned: boolean
      buttonStarted: boolean
      buttonReturned: boolean
    }
    /** The k-of-N texts the progress observer records (the T-480 test). */
    progressTexts?: string[]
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

// The served reality since T-511 (D-453): the shell's MATRIX data
// surface rides the projects store's served `ProjectColumn`s — the
// mock's `projects_list` answers set S's ACTIVE columns, so the
// project filter carries the served world's two ("parser-core 0" and
// "sync-engine 1"; the third fixture project, "mobile-app 2", is
// ARCHIVED and stays behind the include flag — the store loads the
// active columns only). No seed name reaches the select: "EunomiaSync"
// was the DEV seed's project and left the shell with the seed import.
// The sync panel is NOT seed-fed anymore: it reads the sync store over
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
test('the shell renders its served columns beside the live sync panel (mock cold start)', async ({
  page,
}) => {
  await page.goto('/')
  const options = page.locator('select.filter option')
  await expect(options).toHaveCount(3) // "All projects" + set S's two active columns
  await expect(options.filter({ hasText: 'parser-core 0' }).first()).toBeAttached()
  await expect(options.filter({ hasText: 'sync-engine 1' }).first()).toBeAttached()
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
  // live region while the run ticks. The mock streams the
  // `sync://progress` mirror since T-448 (D-407), and the shell's
  // events wiring folds it into the store (T-455) — the region's
  // "k of N" text is a browser fact now (the T-480 test below pins
  // its growth); this pin holds the region's accessibility shape.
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
  // (already rested, already hidden) and pass vacuously (round-1 P2).
  // A pre-installed observer RECORDS the flip instead, from the
  // mutation records themselves (attributeOldValue — batching-proof):
  // `started` — the resting state was entered (the optimistic start);
  // `returned` — it was left (the store reconciles the flag on every
  // exit). SINCE T-433 (D-437) the rest is the announced state — the
  // observed attribute is `aria-disabled`, the button never carries
  // the native `disabled` on a run (the focus stays with the keyboard
  // user). Each half is falsifiable: a run that never went live
  // records no start; a wedged run records no return.
  await page.evaluate(() => {
    const record: NonNullable<Window['runFlip']> = {
      started: false,
      returned: false,
      buttonStarted: false,
      buttonReturned: false,
    }
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        const { attributeName, oldValue, target } = mutation
        if (!(target instanceof HTMLElement)) continue
        // The button's rest (the optimistic start) and its leave
        // (the answer's reconciliation); old null = the attribute was
        // absent before the change. The flags are the BUTTON's own —
        // keyed on the button target ONLY (the round-1 P3-1 split,
        // kept exclusive by the round-2 P3-2 fix): a mutant dropping
        // the binding reddens here alone.
        if (attributeName === 'aria-disabled' && target.matches('footer.syncbar .btn-primary')) {
          if (oldValue === null) {
            record.buttonStarted = true
          } else {
            record.buttonReturned = true
          }
        }
        // The progress region's hidden flips mirror the same flag —
        // their own flags (round-2 P3-2): the region-labelled
        // assertions read these, and a mutant dropping the region's
        // binding reddens on them alone.
        if (attributeName === 'hidden' && target.matches('.sync-progress')) {
          if (oldValue !== null) {
            record.started = true
          } else {
            record.returned = true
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
  // back — the BUTTON's own flips are asserted separately (the
  // round-1 P3-1 split), so the resting-state binding is the e2e's
  // own oracle, not one the region's flips could mask.
  const flip = await page.evaluate(() => window.runFlip)
  expect(
    flip?.buttonStarted,
    'the run went live (the optimistic flip entered the resting state)',
  ).toBe(true)
  expect(flip?.buttonReturned, 'the run returned (the flag reconciled on the answer)').toBe(true)
  expect(flip?.started, 'the progress region mirrored the live flag').toBe(true)
  expect(flip?.returned, 'the progress region mirrored the reconciliation').toBe(true)
  // The steady state after a completed run: the button free, the
  // region hidden — the same facts the record asserts, read at rest.
  await expect(runButton).toBeEnabled()
  await expect(progress).toBeHidden()
  // The post-run refresh's settled fact: the world stays zero-dirty
  // (the run had nothing to clean) — the counter re-renders beside the
  // stamp, the panel's honest pair after one successful run.
  await expect(page.locator('.sync-counter')).toContainText('no projects with unsynced changes')
})

// The live region's k-of-N facts (T-480, D-407): the mock's syncRun
// streams `sync://progress` (the T-448 landing), and the shell's
// events wiring (T-455) folds the stream into the store — the
// region's text is a FACT now, not the animation alone. In the cold
// world every active row is READY (no target matches — no run
// memory), so the stream grows 0/N → N/N naturally: no staging, the
// run alone is the driver. The observer records the region's texts
// AS THEY MUTATE (the run's whole life is microtasks — the painted
// states are read after it; the record is what proves the growth).
// The browser-level fact is the point (the store's folds are the
// unit battery's): the real region renders the stream's ticks.
test('the live region carries the run’s k-of-N facts from the mock stream (T-480)', async ({
  page,
}) => {
  await page.goto('/')
  // The settled load first (the cold-start pin's order): the zero
  // counter is this world's precondition.
  await expect(page.locator('.sync-counter')).toContainText('no projects with unsynced changes')
  await expect(page.locator('.sync-counter .badge')).toHaveText('0')
  const devGallery = page.locator('.dev-gallery')
  await devGallery.waitFor({ state: 'attached' })
  await devGallery.evaluate((element) => element.remove())

  // The region's text recorder (the MAIN-030 observer idiom, extended
  // with the k-of-N texts): installed BEFORE the run, so the ticks are
  // recorded as they mutate — not read after the world is done. The
  // array is assigned UNCONDITIONALLY: a missing region reads as zero
  // recorded ticks (the pin's own diagnostic), not a type error. The
  // read targets the parity pair's AT name span (D-492): the region's
  // raw textContent doubles since the pair landed (the visually-hidden
  // span + the aria-hidden twin), and the span is what an AT user hears.
  await page.evaluate(() => {
    const texts: string[] = []
    const region = document.querySelector('.sync-progress')
    if (region !== null) {
      const observer = new MutationObserver(() => {
        const value = region.querySelector('.visually-hidden')?.textContent ?? ''
        if (value !== '' && texts[texts.length - 1] !== value) texts.push(value)
      })
      observer.observe(region, { childList: true, characterData: true, subtree: true })
    }
    Object.assign(window, { progressTexts: texts })
  })

  const runButton = page.getByRole('button', { name: 'Run sync' })
  const progress = page.locator('.sync-progress')
  await runButton.click()

  // The settled gate (the MAIN-027 test's): the run's answer folded,
  // the button returned, the region hidden.
  await expect(page.locator('.sync-last')).toBeVisible()
  await expect(runButton).toBeEnabled()
  await expect(progress).toBeHidden()

  // The recorded k-of-N facts: the preflight 0/N opener, the
  // intermediate per-write tick, and the terminal N/N count. The
  // mock's write tail lands every per-write report behind its own
  // microtask (the per-write yield, T-496/D-430 — the owner's ruling
  // on T-480's escalation), so Vue paints each intermediate k instead
  // of coalescing the tail into one paint: the recorded growth on
  // this two-ready-row world is exactly 0 → 1 → 2, with the "1 of 2"
  // tick between the opener and the terminal. The totals are pinned:
  // constant across the ticks, the served world's two active columns;
  // the growth stays monotonic.
  const texts = await page.evaluate(() => window.progressTexts)
  const pairs = (texts ?? []).map((text) => {
    const match = text.match(/^(\d+) of (\d+)$/)
    if (match === null) throw new Error(`the region text is not k-of-N: ${text}`)
    return { done: Number.parseInt(match[1]!, 10), total: Number.parseInt(match[2]!, 10) }
  })
  expect(
    pairs.map((pair) => pair.done),
    `the region recorded the ticks: ${(texts ?? []).join(' | ')}`,
  ).toEqual([0, 1, 2])
  expect(pairs.map((pair) => pair.total)).toEqual([2, 2, 2])
  expect(pairs.every((pair, index) => index === 0 || pair.done >= pairs[index - 1]!.done)).toBe(
    true,
  )
  // The clean world stays clean (the run had nothing to write).
  await expect(page.locator('.sync-counter .badge')).toHaveText('0')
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
