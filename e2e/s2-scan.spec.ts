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

// The file rides the ZERO-COLUMN world: set Z (playwright.config's
// fourth server, port 1423, `VITE_IPC_FIXTURES=z` — the D-413 pinning
// discipline), the only world whose shell renders the UI-012 empty
// state. A locally REUSED 1423 server keeps the world it was started
// with — the smoke spec's recorded caveat; restart it rather than
// reason around it.
test.use({ baseURL: 'http://localhost:1423' })

// Spec §8 S2 (docs/spec.md ~605) — "Scan" — as the §15.1 E2E row and
// §15.4's DoD 2 pin it: Playwright against the Vite dev server with a
// mocked IPC backend (D-007). The entry: the shell's ONLY "Scan
// folder" control is the UI-012 empty state, which renders only when
// the served world has zero project columns — served by set Z here —
// so the specs drive the REAL empty-state button into App.vue's own
// `startScanEntry`: the same `useScanFlow` composable, the same
// ScanDialog window, the shell's own region (T-583/D-521; the D-517
// showcase stand-in is superseded for every surface but one). The
// shell structurally has no SECOND scan entry — its only control
// gates on zero columns — so the one surface that needs a re-entry
// after a commit (re-scan the tracked world, re-commit the re-offered
// path, no duplicate) stays on the DEV showcase
// (`#screen=projects-scan`) riding the SAME set-Z world: one app, one
// Pinia, so the commit tail (the columns refresh) is asserted on the
// shell itself — the toolbar filter and the matrix columns are the S2
// success criterion.
//
// The scanned root is stood in at the facade seam (the native folder
// dialog cannot run in a browser): `/home/dev/src` — the fixture
// projects' parent — so one cold-world scan classifies every group the
// world can serve: set Z's one project is archived ("task-board 0" — a
// Skipped row, reason archived), the two fixture exclusions under
// /home/dev/src/excluded are Skipped rows (in exclusions),
// `<root>/node_modules` is the mock walk's one excluded-name skip, and
// `<root>/discovered-repo` is the mock's synthetic New row (the mock
// keeps the New group non-empty on EVERY scan of any root — its
// documented stand-in; the real walker offers only what it finds).
// "Already added" is servable only after a commit makes a path
// tracked, so that classification (and PRJ-002's
// known-rows-carry-no-checkboxes fact on a REAL known row) is pinned
// by the re-entry test. Roots are chosen so no path is classified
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

test('the empty state\'s "Scan folder" opens the shell\'s flow, streams progress and classifies the world (S2 main)', async ({
  page,
}) => {
  await page.goto('/')
  // The zero-column world's shell: the UI-012 empty state is the ONLY
  // scan surface — its message is the gate's visible fact and the
  // button is the entry under test.
  await expect(page.locator('.empty-state')).toContainText('No projects yet.')
  await expect(page.getByRole('button', { name: 'Scan folder' })).toBeVisible()
  await stubPickedFolder(page, '/home/dev/src')
  await recordScanProgress(page)

  await page.getByRole('button', { name: 'Scan folder' }).click()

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

  // Already added: the zero-column world has nothing tracked yet —
  // the group renders empty (chip 0); the with-rows pin lives in the
  // re-entry test, where a commit has made a path known.
  await expect(knownGroup.locator('h3 .chip')).toHaveText('0')

  // Skipped: every row carries its reason badge and fix hint — the S2
  // success criterion ("skipped items are marked with reasons"). Set
  // Z serves the archived reason through its one archived project.
  await expect(skippedGroup.locator('h3 .chip')).toHaveText('4')
  const archivedRow = skippedGroup.locator('.scan-row-skip').filter({ hasText: 'task-board-0' })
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
  // the way out): the world stays zero-column — no columns, one
  // filter option — and the entry REMAINS (the gate's own fact; the
  // arm's class is shared with the other UI-012 states, so the pin is
  // the button, not the class).
  await scanWindow.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(0)
  await expect(page.locator('select.filter option')).toHaveCount(1)
  await expect(await trackedProjectCount(page)).toBe(0)
  await expect(page.getByRole('button', { name: 'Scan folder' })).toBeVisible()
  await expect(page.locator('.add-flow-region')).toHaveCount(0)
})

test("Add selected lands the world's FIRST column in the shell, and the entry gates away (S2 main, DoD 2)", async ({
  page,
}) => {
  await page.goto('/')
  await stubPickedFolder(page, '/home/dev/src')
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(0)

  await page.getByRole('button', { name: 'Scan folder' }).click()
  const scanWindow = page.getByRole('dialog', { name: 'Scan — /home/dev/src' })
  await expect(scanWindow.locator('.scan-results')).toBeVisible()

  // The one New row is checked; "Add selected" commits exactly it.
  await scanWindow.getByRole('button', { name: 'Add selected' }).click()

  // Success criterion: the committed project is visible as a matrix
  // column — the empty world's FIRST one, filter included.
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(1)
  const column = page.locator('.grid-head .c-proj').nth(0)
  await expect(column.locator('.proj-name')).toHaveText('discovered-repo')
  await expect(column.locator('.proj-label')).toHaveText('DISCOV')
  await expect(page.locator('select.filter option')).toHaveCount(2)
  await expect(
    page.locator('select.filter option').filter({ hasText: 'discovered-repo' }).first(),
  ).toBeAttached()

  // The commit consumed the entry: the world is no longer zero-column,
  // so the shell's only "Scan folder" control is gone (the D-521
  // reading-2 fact the fork rests on). The pin is the BUTTON, not the
  // `.empty-state` class: set Z serves no library rows, so the arm
  // behind the class hands over to the no-instructions state here.
  await expect(page.getByRole('button', { name: 'Scan folder' })).toHaveCount(0)
  await expect(await trackedProjectCount(page)).toBe(1)
  await expect(page.locator('.add-flow-region')).toHaveCount(0)
})

test('re-scanning a tracked world answers "Already added" for the committed repo, and re-committing adds no duplicate (S2 main, DoD 2; the showcase re-entry)', async ({
  page,
}) => {
  // The shell has no second scan entry (its only control gates on the
  // zero-column world — D-521 reading 2), so the re-entry surface
  // rides the DEV showcase — the recorded stand-in — on the SAME
  // set-Z world: the commit below adds the column to the shell, the
  // re-scan classifies it "Already added", and committing the mock's
  // re-offered New row must not duplicate.
  await page.goto('/#screen=projects-scan')
  await stubPickedFolder(page, '/home/dev/src')
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(0)

  await page.getByRole('button', { name: 'Run the scan flow' }).click()
  const scanWindow = page.getByRole('dialog', { name: 'Scan — /home/dev/src' })
  await expect(scanWindow.locator('.scan-results')).toBeVisible()

  await scanWindow.getByRole('button', { name: 'Add selected' }).click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(1)

  // Re-entry: the tracked world's truth shows — the committed
  // repository is in "Already added" now, and the mock's synthetic New
  // row re-offers the same path. PRJ-002 on a REAL known row: no
  // checkbox (known rows are not offers). Committing that re-offer
  // must not duplicate: the duplicate guard answers already-added and
  // the columns stay exactly one.
  await page.getByRole('button', { name: 'Run the scan flow' }).click()
  const secondRun = page.getByRole('dialog', { name: 'Scan — /home/dev/src' })
  await expect(secondRun.locator('.scan-results')).toBeVisible()
  const { newGroup, knownGroup } = scanGroups(page)
  await expect(knownGroup.locator('h3 .chip')).toHaveText('1')
  await expect(knownGroup).toContainText('discovered-repo')
  await expect(knownGroup.locator('input')).toHaveCount(0)
  await expect(newGroup.locator('h3 .chip')).toHaveText('1')

  await secondRun.getByRole('button', { name: 'Add selected' }).click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(1)
  await expect(page.locator('select.filter option')).toHaveCount(2)
  await expect(await trackedProjectCount(page)).toBe(1)
  await expect(page.locator('.showcase-region')).toHaveCount(0)
})

test('Scan again re-runs the same root and re-checks the New rows; leaving adds nothing (S2 alt: scanning again)', async ({
  page,
}) => {
  await page.goto('/')
  await stubPickedFolder(page, '/home/dev/src')
  await expect(page.getByRole('button', { name: 'Scan folder' })).toBeVisible()

  await page.getByRole('button', { name: 'Scan folder' }).click()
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

  // Leaving: the window closes, nothing was committed — the world
  // stays zero-column and the entry remains.
  await scanWindow.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(0)
  await expect(page.locator('select.filter option')).toHaveCount(1)
  await expect(await trackedProjectCount(page)).toBe(0)
  await expect(page.getByRole('button', { name: 'Scan folder' })).toBeVisible()
  await expect(page.locator('.add-flow-region')).toHaveCount(0)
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
  // commit's discovered set, and the shell's region stays clean.
  await page.goto('/')
  await stubPickedFolder(page, '/home/dev/src')
  await armCancelOnFirstProgressTick(page)
  await expect(page.getByRole('button', { name: 'Scan folder' })).toBeVisible()

  await page.getByRole('button', { name: 'Scan folder' }).click()

  // The cancelled arm closed the window: no results view ever settles
  // (a completed walk would leave the window open on the results; a
  // refused start would close it AND surface the region error — the
  // closed-and-clean state is the cancellation's own).
  await expect(page.locator('dialog[open]')).toHaveCount(0)

  // Nothing followed the cancellation: the world stays zero-column
  // (no columns, one filter option), the entry remains, and the
  // shell's own region carried no error.
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(0)
  await expect(page.locator('select.filter option')).toHaveCount(1)
  await expect(await trackedProjectCount(page)).toBe(0)
  await expect(page.getByRole('button', { name: 'Scan folder' })).toBeVisible()
  await expect(page.locator('.add-flow-region')).toHaveCount(0)
})
