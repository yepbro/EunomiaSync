import { expect, test, type Page } from '@playwright/test'

import { stubPickedFolder } from './project-flow-seam'
import { stageUnavailable } from './sync-panel-seam'

// Spec §15.4 DoD 19 — "Unavailable project" (D-09) — as its E2E check
// pin names it: Playwright against the Vite dev server with a mocked
// IPC backend (D-007), the served S world.
//
// The folder-gone fact is staged through the mock's availability twin
// (`applyMockAvailability` — the backend's check-pass shape: the row
// updates AND the real `state://project-availability` event emits, the
// projects store folds it exactly like production folds a moved
// folder). Everything after that event is the landed UI: the circle-
// slash marking with its visible "unavailable" word, the D-09 action
// pair under the marking, and the two actions' real command paths —
// "Locate…" through the folder pick (stood in at the facade seam, the
// native dialog cannot run in a browser) into `project_relink`, whose
// mock twin clears the marking the way the real command's `.git`-verified
// relink does; "Archive" through UI-010's typed-name ask into
// `project_archive`, after which the project leaves the matrix. The
// sync-side fact the D-09 row pins — "the sync skips such a project and
// does not stop" — is S7's own alt arm (s7-sync.spec.ts).

/** The parser-core 0 column's header box (name, marking, actions). */
function parserColumn(page: Page) {
  return page.locator('.grid-head .c-proj').filter({ hasText: 'parser-core 0' })
}

/** Removes the dev gallery (dev-server chrome overlapping the footer). */
async function removeDevGallery(page: Page): Promise<void> {
  const devGallery = page.locator('.dev-gallery')
  await devGallery.waitFor({ state: 'attached' })
  await devGallery.evaluate((element) => element.remove())
}

test('a moved folder shows the unavailable marking with the Locate… and Archive actions, and Locate restores it (DoD 19, D-09)', async ({
  page,
}) => {
  await page.goto('/')
  await removeDevGallery(page)
  // The world's baseline: two columns; parser-core 0 carries the
  // fixture's external-modified marking (the §5.7 fact a relink does
  // not touch — the Locate below returns it to THIS state, the
  // marking cleared but the flag standing).
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(2)
  await expect(parserColumn(page).locator('.proj-sub')).toHaveText('modified externally')
  await expect(parserColumn(page).locator('.proj-actions')).toHaveCount(0)

  // The folder disappears (the backend's availability pass answer —
  // the real event fold, D-112's shape).
  await stageUnavailable(page, 'parser-core 0', 'missing')

  // The marking: the circle-slash line with the visible word (the
  // icon-and-text anatomy, MAIN-028 — the icon is part of the DoD's
  // "icon and text" marking, pinned beside the word), and the D-09
  // pair under it with their named accessible forms (two columns must
  // not share a bare "Locate…").
  await expect(parserColumn(page).locator('.proj-sub.st-off svg')).toHaveCount(1)
  await expect(parserColumn(page).locator('.proj-sub.st-off')).toContainText('unavailable')
  const locate = parserColumn(page).getByRole('button', {
    name: 'Locate project folder — parser-core 0',
  })
  const archive = parserColumn(page).getByRole('button', {
    name: 'Archive project — parser-core 0',
  })
  await expect(locate).toBeVisible()
  await expect(archive).toBeVisible()
  await expect(locate).toHaveText('Locate…')
  await expect(archive).toHaveText('Archive')

  // Locate…: the folder picker stands in — the moved folder's NEW
  // home (the common case: the folder moved, the user locates it
  // there). `project_relink` moves the row's path (a re-send of the
  // row's own location would converge to nothing — D-208 point 3 —
  // and the mock's staged marking is fixture state it leaves alone)
  // and the freshly verified folder clears the marking: the column is
  // an ordinary column again — its fixture's external marking stands
  // (the relink touches the availability alone), the pair gone.
  await stubPickedFolder(page, '/home/dev/src/parser-core-0-moved')
  await locate.click()
  await expect(parserColumn(page).locator('.proj-sub')).toHaveText('modified externally')
  await expect(parserColumn(page).locator('.proj-actions')).toHaveCount(0)
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(2)
})

test('Archive confirms through the typed-name ask and the project leaves the matrix (DoD 19, D-09)', async ({
  page,
}) => {
  await page.goto('/')
  await removeDevGallery(page)
  await stageUnavailable(page, 'parser-core 0', 'missing')
  const archive = parserColumn(page).getByRole('button', {
    name: 'Archive project — parser-core 0',
  })
  await expect(archive).toBeVisible()

  // The UI-010 typed-name ask opens on the SERVED column's name; the
  // confirm stays disabled until the typed name matches (informed
  // consent, NFR-021).
  await archive.click()
  const ask = page.getByRole('dialog', { name: 'Archive project' })
  await expect(ask).toBeVisible()
  await expect(ask).toContainText('"parser-core 0" will be archived')
  await expect(ask).toContainText('You can restore it later from the "Archived projects" screen.')
  const confirm = ask.getByRole('button', { name: 'Archive', exact: true })
  const nameInput = ask.getByLabel('Type the project name to confirm')
  await expect(confirm).toBeDisabled()
  await nameInput.fill('parser-core 9')
  await expect(confirm).toBeDisabled()
  await nameInput.fill('parser-core 0')
  await expect(confirm).toBeEnabled()

  // The confirmed send: the project leaves the ACTIVE matrix (the
  // filter serves the remaining pair), the folder itself untouched.
  await confirm.click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(1)
  await expect(
    page.locator('.grid-head .c-proj').filter({ hasText: 'sync-engine 1' }),
  ).toBeVisible()
  await expect(page.locator('select.filter option')).toHaveCount(2)
})
