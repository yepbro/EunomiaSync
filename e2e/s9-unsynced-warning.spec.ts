import { expect, test, type Page } from '@playwright/test'

import { fireDirtyRecalc, stageMockRow, stageUnavailable } from './sync-panel-seam'

// Spec §8 S9 (docs/spec.md ~619) — "Warning about unsynced changes" —
// as the §15.1 E2E row and §15.4's DoD 9 pin it: Playwright against the
// Vite dev server with a mocked IPC backend (D-007), the served S world
// (nothing dirty at the start — the smoke suite's cold-start pin).
//
// The MAIN flow's edit is a real UI edit: unchecking an assigned cell
// sends `assignment_set` (the assignment leaves; S3's "the assignment
// is in the DB right away"). The dirty VERDICT that follows an edit is
// the backend's recalculation service's answer over the new build hash
// (DB-021) — a fact the mock cannot derive (no build exists for its
// rows), so the mock's commit seam (`armMockDirtyRecalc`, the debounced
// pass the backend's commit hook stands in for) serves the row flag as
// the verdict. The specs stage the flag and fire the SAME pass the
// committed mutation arms — the mock's recorded posture ("UI tests
// stage their own worlds by editing the row directly",
// src/ipc/mock/state.ts) — and everything after that event is real:
// the `state://dirty` fold into the sync store, the counter pill's
// plural forms, the matrix column dots, the "Unsynced changes"
// dialog's rows and target-file reads, the run that cleans the verdict.
// The spec's 150 ms debounce floor is the Rust seam's own number
// (src/ipc/mock/state.ts documents the mock's debounce as a macrotask,
// the floor unmodelled); this suite pins the behavior chain — the
// warning appears after the edit's verdict lands, counts the dirty
// projects exactly, and disappears after a sync — not the backend's
// delay.

/** The counter pill (MAIN-024's last fact). */
function counterPill(page: Page) {
  return page.locator('.sync-counter')
}

/** The dirty-project column dot (the matrix's live marking, D-478). */
function columnSub(page: Page, projectName: string) {
  return page.locator('.grid-head .c-proj').filter({ hasText: projectName }).locator('.proj-sub')
}

/** The clean column sub-line's display form (MAIN-028: day-month-time). */
const SUB_LINE_FORM = /^[A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} (AM|PM)$/

/** Removes the dev gallery (dev-server chrome overlapping the footer). */
async function removeDevGallery(page: Page): Promise<void> {
  const devGallery = page.locator('.dev-gallery')
  await devGallery.waitFor({ state: 'attached' })
  await devGallery.evaluate((element) => element.remove())
}

test('an edit raises the counter, it matches the dirty projects, and a sync clears it (S9 main, DoD 9)', async ({
  page,
}) => {
  await page.goto('/')
  await removeDevGallery(page)
  // The settled cold start: the warning absent, the zero form served.
  // (The columns carry the fixture's §5.7 markings — "modified
  // externally" / "target deleted" — which outrank dirty in the
  // header's status precedence, so the dirty verdicts below show in
  // the PILL, the S9 surface, not in the column markings.)
  await expect(counterPill(page)).toContainText('no projects with unsynced changes')
  await expect(counterPill(page).locator('.badge')).toHaveText('0')

  // The edit: the assigned cell "Document public APIs 0" in the
  // parser-core 0 column is unchecked — a real `assignment_set` send.
  await page
    .getByRole('checkbox', {
      name: 'Document public APIs 0 — parser-core 0: Assigned, main variant',
    })
    .click()
  // The cell cleared in the matrix: the state label flipped to "Not
  // assigned" — the assignment left right away (the accessible name
  // is the served cell state's own text).
  await expect(
    page.getByRole('checkbox', { name: 'Document public APIs 0 — parser-core 0: Not assigned' }),
  ).toBeAttached()

  // The edited project's dirty verdict lands (the commit seam's pass
  // — see the header): the warning appears with the SINGULAR form.
  await stageMockRow(page, 'parser-core 0', { dirty: true })
  await fireDirtyRecalc(page)
  await expect(counterPill(page)).toContainText('1 project with unsynced changes')
  await expect(counterPill(page).locator('.badge')).toHaveText('1')

  // A second dirty project: the counter counts BOTH — the S9 success
  // criterion ("the counter matches the number of dirty projects").
  await stageMockRow(page, 'sync-engine 1', { dirty: true })
  await fireDirtyRecalc(page)
  await expect(counterPill(page)).toContainText('2 projects with unsynced changes')
  await expect(counterPill(page).locator('.badge')).toHaveText('2')

  // The pill opens the "Unsynced changes" dialog (MAIN-026): one row
  // per dirty project with its target file — the served pair, in
  // `sort_order` order.
  await counterPill(page).click()
  const dialog = page.getByRole('dialog', { name: 'Unsynced changes' })
  await expect(dialog).toBeVisible()
  const rows = dialog.locator('tbody tr')
  await expect(rows).toHaveCount(2)
  // The parity-pair cells double their text (the visually-hidden name
  // span + the aria-hidden twin, D-492) — the AT name span is the
  // assertion's target.
  await expect(rows.nth(0).locator('.ss-proj .visually-hidden')).toHaveText('parser-core 0')
  await expect(rows.nth(0).locator('.ss-file code')).toHaveText(
    '/home/dev/src/parser-core-0/AGENTS.md',
  )
  await expect(rows.nth(1).locator('.ss-proj .visually-hidden')).toHaveText('sync-engine 1')
  await expect(rows.nth(1).locator('.ss-file code')).toHaveText(
    '/home/dev/src/sync-engine-1/AGENTS.md',
  )

  // The dialog's Run sync starts the run (MAIN-026's convenience
  // start): the window closes and the run writes both projects — the
  // finish's summary opens (the settled gate; the mock run resolves
  // inside microtasks, so the summary is the post-click truth).
  await dialog.getByRole('button', { name: 'Run sync' }).click()
  const summary = page.getByRole('dialog', { name: 'Sync summary' })
  await expect(summary).toBeVisible()
  await expect(summary.locator('.ss-run-badge')).toHaveText('success')
  await summary.getByRole('button', { name: 'Close' }).click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)

  // The warning disappeared after the sync (S9 main's own sentence):
  // the pill is back to the zero form, and the written projects'
  // OUT-020 fact holds — the §5.7 flags cleared with the stamps, so
  // both columns carry clean stamped sub-lines now (the retrying form
  // pin; it cannot pass on the old markings' text).
  await expect(counterPill(page)).toContainText('no projects with unsynced changes')
  await expect(counterPill(page).locator('.badge')).toHaveText('0')
  await expect(columnSub(page, 'parser-core 0')).toHaveText(SUB_LINE_FORM)
  await expect(columnSub(page, 'sync-engine 1')).toHaveText(SUB_LINE_FORM)
  await expect(page.locator('.sync-last')).toContainText('Last successful sync:')
})

test('after a partial sync the counter keeps exactly the still-dirty skipped project (S9: the count stays the dirty projects)', async ({
  page,
}) => {
  await page.goto('/')
  await removeDevGallery(page)
  await expect(counterPill(page)).toContainText('no projects with unsynced changes')

  // Both projects dirty, and parser-core 0's folder gone: the run will
  // skip it (the dirty verdict of an unavailable project is not
  // cleaned — the file was not written) and write the other.
  await stageMockRow(page, 'parser-core 0', { dirty: true })
  await stageMockRow(page, 'sync-engine 1', { dirty: true })
  await fireDirtyRecalc(page)
  await stageUnavailable(page, 'parser-core 0', 'missing')
  await expect(counterPill(page)).toContainText('2 projects with unsynced changes')

  await page.locator('footer.syncbar').getByRole('button', { name: 'Run sync' }).click()

  // The partial finish: one written, one skipped.
  const summary = page.getByRole('dialog', { name: 'Sync summary' })
  await expect(summary).toBeVisible()
  await expect(summary.locator('.ss-run-badge')).toHaveText('partial')
  await expect(
    summary.locator('tbody tr').filter({ hasText: 'parser-core 0' }).locator('.ss-st'),
  ).toHaveText('skipped')
  await expect(
    summary.locator('tbody tr').filter({ hasText: 'sync-engine 1' }).locator('.ss-st'),
  ).toHaveText('written')
  await summary.getByRole('button', { name: 'Close' }).click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)

  // The counter matches the dirty projects EXACTLY: the skipped
  // project stays dirty (the file was not written — its verdict is
  // not cleaned), the written one cleaned — the pill counts one, in
  // the singular form; the written column also lost its fixture
  // marking (the flags cleared with the stamp).
  await expect(counterPill(page)).toContainText('1 project with unsynced changes')
  await expect(counterPill(page).locator('.badge')).toHaveText('1')
  await expect(columnSub(page, 'parser-core 0')).toHaveText('unavailable')
  await expect(columnSub(page, 'sync-engine 1')).toHaveText(SUB_LINE_FORM)
})
