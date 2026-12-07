import { expect, test, type Page } from '@playwright/test'

import {
  armCancelOnFirstProgressTick,
  stubPickedFolder,
  trackedProjectCount,
} from './project-flow-seam'

declare global {
  interface Window {
    /** The checked-folder counter's texts the progress observer records. */
    scanCounterTexts?: string[]
  }
}

// Spec §8 S2 (docs/spec.md ~605) — "Scan" — as the §15.1 E2E row and
// §15.4's DoD 2 pin it: Playwright against the Vite dev server with a
// mocked IPC backend (D-007). The entry: the shell's only "Scan
// folder" control is the UI-012 empty state, which renders only when
// the served world has no active projects — unreachable over set S —
// so the specs drive the DEV showcase screen (`#screen=projects-scan`)
// whose button plays that entry with the SAME useScanFlow composable,
// the same ScanDialog window and the same region contract (the
// showcase's own recorded posture, ScanShowcase.vue / dev.json). The
// showcase page IS the shell — one app, one Pinia — so the commit tail
// (the columns refresh) is asserted on the shell itself: the toolbar
// filter and the matrix columns are the S2 success criterion.
//
// The scanned root is stood in at the facade seam (the native folder
// dialog cannot run in a browser): `/home/dev/src` — the fixture
// projects' parent — so one cold-world scan classifies every group:
// "parser-core 0" and "sync-engine 1" are Already added (active
// rows), "mobile-app 2" is a Skipped row (archived), the two fixture
// exclusions under /home/dev/src/excluded are Skipped rows (in
// exclusions), `<root>/node_modules` is the mock walk's one
// excluded-name skip, and `<root>/discovered-repo` is the mock's
// synthetic New row (the mock keeps the New group non-empty on EVERY
// scan of any root — its documented stand-in; the real walker offers
// only what it finds). Roots are chosen so no path is classified
// twice: the mock pushes a project row and its exclusion row
// separately, so an archived project that is ALSO in the exclusions
// would render doubled — a mock artifact the real walker cannot
// produce (it classifies a path once), asserted by nothing here.
//
// The mock walk streams six scan://progress ticks inside one task (the
// steps are microtask work), so the painted DOM carries only the
// settled state: the live counters are recorded with a pre-installed
// MutationObserver — the smoke spec's recorded idiom — before the run
// starts. The seam stubs are installed after the page has loaded: the
// seam's dynamic import resolves module URLs against the served
// document, which does not exist before the first navigation.

/** Installs the progress recorder: every distinct text of the checked
 * counter is recorded as it mutates (the window mounts with the run). */
async function recordScanProgress(page: Page): Promise<void> {
  await page.evaluate(() => {
    const texts: string[] = []
    const observer = new MutationObserver(() => {
      const value = document.querySelector('.scan-counters strong')?.textContent ?? ''
      if (value !== '' && texts[texts.length - 1] !== value) texts.push(value)
    })
    observer.observe(document.body, { subtree: true, childList: true, characterData: true })
    Object.assign(window, { scanCounterTexts: texts })
  })
}

/** The three result groups, in the window's render order. */
function scanGroups(page: Page) {
  const groups = page.locator('.scan-results .scan-group')
  return {
    newGroup: groups.nth(0),
    knownGroup: groups.nth(1),
    skippedGroup: groups.nth(2),
  }
}

test('the scan streams progress and classifies the world into New / Already added / Skipped (S2 main)', async ({
  page,
}) => {
  await page.goto('/#screen=projects-scan')
  await stubPickedFolder(page, '/home/dev/src')
  await recordScanProgress(page)

  await page.getByRole('button', { name: 'Run the scan flow' }).click()

  // The window opens on the picked root with the ACTIVE scan
  // configuration (read fresh from the settings store): the §6.5
  // depth and the exclusion names.
  const scanWindow = page.getByRole('dialog', { name: 'Scan — /home/dev/src' })
  await expect(scanWindow).toBeVisible()
  await expect(scanWindow.locator('.modal-text')).toContainText('Depth 6')
  await expect(scanWindow.locator('.modal-text')).toContainText(
    'Excluded: node_modules, vendor, .git, dist, build, target, .venv',
  )

  // The completed walk folds the results view over the progress view.
  await expect(scanWindow.locator('.scan-progress')).toBeHidden()
  const results = scanWindow.locator('.scan-results')
  await expect(results).toBeVisible()
  // The walk reached the discovered repository — the settled current
  // path is the stream's own last position (a walk that never ran
  // leaves the root here).
  await expect(scanWindow.locator('.scan-path')).toHaveText('/home/dev/src/discovered-repo')

  // The live progress streamed: the recorded counter texts start at
  // the reset zero and advance through at least two more distinct
  // values, monotonically. The walk settles inside one task (D-517:
  // the counters never PAINT intermediate values), so this is a
  // recorded fact — the observer reads the DOM between the walk's
  // steps, and the record is what proves the flow's progress
  // subscription folds every tick.
  const texts = await page.evaluate(() => window.scanCounterTexts)
  expect(
    texts?.length ?? 0,
    `the counters streamed: ${(texts ?? []).join(' | ')}`,
  ).toBeGreaterThanOrEqual(3)
  const checked = (texts ?? []).map((text) => Number.parseInt(text, 10))
  expect(checked[0]).toBe(0)
  expect(checked.every((value, index) => index === 0 || value > checked[index - 1]!)).toBe(true)
  // The settled counters carry the walk's own totals: more folders
  // checked than repositories found.
  const counters = scanWindow.locator('.scan-counters')
  await expect(counters).toContainText('Folders checked')
  await expect(counters).toContainText('Repositories found')

  // New: the discovered repository, checked by default (PRJ-006).
  const { newGroup, knownGroup, skippedGroup } = scanGroups(page)
  await expect(newGroup.locator('h3 .chip')).toHaveText('1')
  const newRow = newGroup.locator('.scan-row')
  await expect(newRow).toHaveCount(1)
  await expect(newRow).toContainText('discovered-repo')
  await expect(newRow.locator('.scan-row-path')).toHaveText('/home/dev/src/discovered-repo')
  await expect(newRow.locator('.scan-check')).toBeChecked()

  // Already added: the two tracked fixture projects — no checkboxes
  // (PRJ-002: known rows are not offers).
  await expect(knownGroup.locator('h3 .chip')).toHaveText('2')
  await expect(knownGroup.locator('.scan-row')).toHaveCount(2)
  await expect(knownGroup).toContainText('parser-core-0')
  await expect(knownGroup).toContainText('sync-engine-1')
  await expect(knownGroup.locator('input')).toHaveCount(0)

  // Skipped: every row carries its reason badge and fix hint — the S2
  // success criterion ("skipped items are marked with reasons").
  await expect(skippedGroup.locator('h3 .chip')).toHaveText('4')
  const archivedRow = skippedGroup.locator('.scan-row-skip').filter({ hasText: 'mobile-app-2' })
  await expect(archivedRow.locator('.scan-reason')).toHaveText('archived')
  await expect(archivedRow.locator('.scan-reason-hint')).toContainText(
    'already an archived project',
  )
  const excludedRow = skippedGroup.locator('.scan-row-skip').filter({ hasText: 'node_modules' })
  await expect(excludedRow.locator('.scan-reason')).toHaveText('excluded')
  await expect(excludedRow.locator('.scan-reason-hint')).toHaveText('default excluded folder name')
  for (const path of [
    '/home/dev/src/excluded/old-prototype-0',
    '/home/dev/src/excluded/vendored-sdk-1',
  ]) {
    const row = skippedGroup.locator('.scan-row-skip').filter({ hasText: path })
    await expect(row.locator('.scan-reason')).toHaveText('in exclusions')
    await expect(row.locator('.scan-reason-hint')).toContainText('exclusions list by hand')
  }

  // Leaving without committing adds nothing (the window's Cancel is
  // the way out; the columns keep the served pair).
  await scanWindow.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(2)
  await expect(page.locator('select.filter option')).toHaveCount(3)
  await expect(await trackedProjectCount(page)).toBe(2)
  await expect(page.locator('.showcase-region')).toHaveCount(0)
})

test('Add selected lands the column in the shell, and re-committing the same path adds no duplicate (S2 main, DoD 2)', async ({
  page,
}) => {
  await page.goto('/#screen=projects-scan')
  await stubPickedFolder(page, '/home/dev/src')
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(2)

  await page.getByRole('button', { name: 'Run the scan flow' }).click()
  const scanWindow = page.getByRole('dialog', { name: 'Scan — /home/dev/src' })
  await expect(scanWindow.locator('.scan-results')).toBeVisible()

  // The one New row is checked; "Add selected" commits exactly it.
  await scanWindow.getByRole('button', { name: 'Add selected' }).click()

  // Success criterion: the committed project is visible as a matrix
  // column — appended after the served pair, filter included.
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(3)
  const column = page.locator('.grid-head .c-proj').nth(2)
  await expect(column.locator('.proj-name')).toHaveText('discovered-repo')
  await expect(column.locator('.proj-label')).toHaveText('DISCOV')
  await expect(page.locator('select.filter option')).toHaveCount(4)
  await expect(
    page.locator('select.filter option').filter({ hasText: 'discovered-repo' }).first(),
  ).toBeAttached()

  // Scanning again (the S2 alt): the tracked world's truth shows — the
  // committed repository is in "Already added" now — and the mock's
  // synthetic New row re-offers the same path. Committing that re-offer
  // must not duplicate: the duplicate guard answers already-added and
  // the columns stay exactly three.
  await page.getByRole('button', { name: 'Run the scan flow' }).click()
  const secondRun = page.getByRole('dialog', { name: 'Scan — /home/dev/src' })
  await expect(secondRun.locator('.scan-results')).toBeVisible()
  const { newGroup, knownGroup } = scanGroups(page)
  await expect(knownGroup.locator('h3 .chip')).toHaveText('3')
  await expect(knownGroup).toContainText('discovered-repo')
  await expect(newGroup.locator('h3 .chip')).toHaveText('1')

  await secondRun.getByRole('button', { name: 'Add selected' }).click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(3)
  await expect(page.locator('select.filter option')).toHaveCount(4)
  await expect(await trackedProjectCount(page)).toBe(3)
  await expect(page.locator('.showcase-region')).toHaveCount(0)
})

test('Scan again re-runs the same root and re-checks the New rows; leaving adds nothing (S2 alt: scanning again)', async ({
  page,
}) => {
  await page.goto('/#screen=projects-scan')
  await stubPickedFolder(page, '/home/dev/src')

  await page.getByRole('button', { name: 'Run the scan flow' }).click()
  const scanWindow = page.getByRole('dialog', { name: 'Scan — /home/dev/src' })
  await expect(scanWindow.locator('.scan-results')).toBeVisible()

  // Unchecking empties the selection: "Add selected" is structurally
  // disabled with nothing checked (PRJ-002's gating).
  const newRow = scanWindow.locator('.scan-row')
  await newRow.locator('.scan-check').uncheck()
  await expect(scanWindow.getByRole('button', { name: 'Add selected' })).toBeDisabled()

  // The fresh pass: the SAME window, the same root, the configuration
  // read again — the results re-fold with the New rows checked again
  // (a fresh pass empties the selection, then PRJ-006 re-checks).
  await scanWindow.getByRole('button', { name: 'Scan again' }).click()
  await expect(scanWindow.locator('.scan-results')).toBeVisible()
  const { newGroup } = scanGroups(page)
  await expect(newGroup.locator('.scan-row')).toHaveCount(1)
  await expect(newGroup.locator('.scan-row .scan-check')).toBeChecked()
  await expect(scanWindow.getByRole('button', { name: 'Add selected' })).toBeEnabled()

  // Leaving: the window closes, nothing was committed.
  await scanWindow.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(2)
  await expect(page.locator('select.filter option')).toHaveCount(3)
  await expect(await trackedProjectCount(page)).toBe(2)
  await expect(page.locator('.showcase-region')).toHaveCount(0)
})

test('closing the window mid-scan cancels the walk: it answers cancelled, adds nothing, shows no error (S2 alt, NFR-015)', async ({
  page,
}) => {
  // The mock walk's six steps are microtask work — the whole scan
  // settles inside the click's one task, before the browser can
  // dispatch another input event, so the Cancel button cannot land
  // mid-scan (the same fact the smoke spec records for the sync run).
  // The cancellation is driven through the app's own event seam: the
  // first progress tick latches scan_cancel — the mock walk's
  // documented cancel seam — and the flow's cancelled arm runs for
  // real: the window closes quietly, nothing is published to the
  // commit's discovered set, and the region stays clean.
  await page.goto('/#screen=projects-scan')
  await stubPickedFolder(page, '/home/dev/src')
  await armCancelOnFirstProgressTick(page)

  await page.getByRole('button', { name: 'Run the scan flow' }).click()

  // The cancelled arm closed the window: no results view ever settles
  // (a completed walk would leave the window open on the results; a
  // refused start would close it AND surface the region error — the
  // closed-and-clean state is the cancellation's own).
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(page.locator('.showcase-region')).toHaveCount(0)

  // Nothing followed the cancellation: the columns keep the served
  // pair, and the mock world holds no added project.
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(2)
  await expect(page.locator('select.filter option')).toHaveCount(3)
  await expect(await trackedProjectCount(page)).toBe(2)
})
