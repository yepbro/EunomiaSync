import { expect, test, type Page } from '@playwright/test'

import { stageMockRow, stageUnavailable, stubSyncRunSkip } from './sync-panel-seam'

// Spec §8 S7 (docs/spec.md ~615) — "Sync" — as the §15.1 E2E row and
// §15.4's DoD 10 pin it: Playwright against the Vite dev server with a
// mocked IPC backend (D-007), the same S world the smoke suite serves
// (playwright.config pins VITE_IPC_FIXTURES=s): "parser-core 0" (active,
// never synced) and "sync-engine 1" (active, last synced 2026-11-19)
// are the served columns; "mobile-app 2" is archived behind the flag.
//
// The main flow runs the mock's own `sync_run` stand-in end to end —
// the flag guard, phase 1's per-row decisions, the `sync://progress`
// stream, the counted finish and the after-sync passes are real (the
// store folds the answer; the panel opens the summary). The alternative
// paths use the world-staging and facade-seam posture of
// sync-panel-seam.ts for the two arms the mock documents as not
// modelled: the scheme-B preflight skip (the mock builds nothing — its
// recorded limit is "the build itself (no library state)") and
// the world flags the row carries (`writeFails` — the phase-3 refusal;
// `applyMockAvailability` — the D-09 folder probe). Everything the
// assertions read is the UI: the panel's stamp and partial note, the
// auto-opened summary window (badge, counters, exactly one status chip
// per row, the E_* code and §10 hint on skip and error rows), the
// matrix column sub-lines carrying the OUT-020 stamps.
//
// The served S world's §5.7 facts shape the OUT-020 observables: the
// fixture marks parser-core 0 externally modified and sync-engine 1
// target-deleted (the generator's deterministic picks over the seeded
// synced pattern), so both columns start with a WARNING marking, not a
// stamp or the never-synced note. A written run clears the flags and
// stamps the row (the mock's written arm), so OUT-020's UI fact reads:
// written columns gain their clean day-month-time sub-line; a skipped
// or failed project keeps its previous marking (OUT-020's keep). The
// day changes between the fixture era (2026-11-19) and any real run
// day, so "the stamp appeared/changed" is a deterministic fact without
// pinning a clock. (The header's status precedence — unavailable >
// deleted > external > dirty > ok, src/stores/projects/mappers.ts —
// keeps a marked column marked when only its dirty verdict moves.)

/** The clean column sub-line's display form (MAIN-028: day-month-time). */
const SUB_LINE_FORM = /^[A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} (AM|PM)$/

/** Removes the dev gallery (dev-server chrome overlapping the footer). */
async function removeDevGallery(page: Page): Promise<void> {
  const devGallery = page.locator('.dev-gallery')
  await devGallery.waitFor({ state: 'attached' })
  await devGallery.evaluate((element) => element.remove())
}

/** The panel's Run sync control (the ONE run entry, MAIN-024). */
function runButton(page: Page) {
  return page.locator('footer.syncbar').getByRole('button', { name: 'Run sync' })
}

/** The auto-opened (or opener-opened) summary window. */
function summaryDialog(page: Page) {
  return page.getByRole('dialog', { name: 'Sync summary' })
}

/** One summary table row, found by the project's display name. */
function summaryRow(dialog: ReturnType<typeof summaryDialog>, projectName: string) {
  return dialog.locator('tbody tr').filter({ hasText: projectName })
}

test('Run sync writes both projects and the success summary opens with one status per row (S7 main, DoD 10)', async ({
  page,
}) => {
  await page.goto('/')
  await removeDevGallery(page)
  // The settled cold start: no stamp slot yet (no run has finished),
  // the zero pill (nothing dirty). The column sub-lines carry the
  // fixture world's §5.7 markings (see the header): parser-core 0
  // modified externally, sync-engine 1 target deleted — both the run
  // will clear when it writes the rows.
  await expect(page.locator('.sync-counter')).toContainText('no projects with unsynced changes')
  await expect(page.locator('.sync-counter .badge')).toHaveText('0')
  await expect(page.locator('.sync-last')).toHaveCount(0)
  await expect(
    page.locator('.grid-head .c-proj').filter({ hasText: 'parser-core 0' }).locator('.proj-sub'),
  ).toHaveText('modified externally')
  await expect(
    page.locator('.grid-head .c-proj').filter({ hasText: 'sync-engine 1' }).locator('.proj-sub'),
  ).toHaveText('target deleted')

  await runButton(page).click()

  // The success summary opens on the finish (MAIN-024's own act):
  // badge, note, counters — and exactly one status per project, the
  // S7 success criterion's first half.
  const dialog = summaryDialog(page)
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('.ss-run-badge')).toHaveText('success')
  await expect(dialog.locator('.ss-subtitle')).toContainText(
    'Every active project was written or left unchanged.',
  )
  await expect(dialog.locator('.ss-count--written strong')).toHaveText('2')
  await expect(dialog.locator('.ss-count--unchanged strong')).toHaveText('0')
  await expect(dialog.locator('.ss-count--skipped strong')).toHaveText('0')
  await expect(dialog.locator('.ss-count--failed strong')).toHaveText('0')
  // One row per project, each with exactly ONE status chip and no
  // code chip (OUT-009: reasons and codes belong to skips and errors
  // only); the row names the built target file.
  const parserRow = summaryRow(dialog, 'parser-core 0')
  const engineRow = summaryRow(dialog, 'sync-engine 1')
  for (const row of [parserRow, engineRow]) {
    await expect(row).toHaveCount(1)
    await expect(row.locator('.ss-st')).toHaveCount(1)
    await expect(row.locator('.ss-st')).toHaveText('written')
    await expect(row.locator('.ss-code-row')).toHaveCount(0)
  }
  await expect(parserRow.locator('.ss-file code')).toHaveText(
    '/home/dev/src/parser-core-0/AGENTS.md',
  )
  await expect(engineRow.locator('.ss-file code')).toHaveText(
    '/home/dev/src/sync-engine-1/AGENTS.md',
  )
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)

  // OUT-020 (DB-024) beside the §5.7 clear: both projects were
  // written, so both columns gain clean stamped sub-lines (the
  // written rows' flags cleared with the stamp — the mock's written
  // arm). The panel's last-success slot appears in the pinned display
  // form (the smoke suite's MAIN_027 pin); sync-engine 1's sub-line
  // moved off the fixture era's "target deleted" marking — the form
  // pin re-reads (toHaveText retries through the post-run load), and
  // it cannot pass on the old marking's text, so the move is pinned.
  const stamp = page.locator('.sync-last')
  await expect(stamp).toBeVisible()
  await expect(stamp).toContainText('Last successful sync:')
  await expect(
    page.locator('.grid-head .c-proj').filter({ hasText: 'parser-core 0' }).locator('.proj-sub'),
  ).toHaveText(SUB_LINE_FORM)
  await expect(
    page.locator('.grid-head .c-proj').filter({ hasText: 'sync-engine 1' }).locator('.proj-sub'),
  ).toHaveText(SUB_LINE_FORM)

  // The run is now the served last terminal attempt: the panel's
  // summary opener appeared and reopens the SAME summary through
  // sync_last_result (OUT-009/MAIN-031).
  const opener = page.locator('footer.syncbar .sync-summary-open')
  await expect(opener).toBeVisible()
  await opener.click()
  await expect(summaryDialog(page)).toBeVisible()
  await expect(summaryRow(summaryDialog(page), 'parser-core 0').locator('.ss-st')).toHaveText(
    'written',
  )
})

test('an unavailable project is skipped with its code while the others are written (S7 alt, D-09 skip)', async ({
  page,
}) => {
  await page.goto('/')
  await removeDevGallery(page)
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(2)

  // The folder probe fails for parser-core 0 (the real event the
  // projects store folds — the D-09 marking appears before the run).
  await stageUnavailable(page, 'parser-core 0', 'missing')
  const parserColumn = page.locator('.grid-head .c-proj').filter({ hasText: 'parser-core 0' })
  await expect(parserColumn.locator('.proj-sub')).toHaveText('unavailable')

  await runButton(page).click()

  // The run finishes `partial`: the skip did not stop it (§9.4 —
  // "Projects with the skipped status do not stop the run").
  const dialog = summaryDialog(page)
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('.ss-run-badge')).toHaveText('partial')
  await expect(dialog.locator('.ss-count--written strong')).toHaveText('1')
  await expect(dialog.locator('.ss-count--skipped strong')).toHaveText('1')
  // The skipped row carries its code chip and the §10 what-to-do hint
  // (UI-011) beside the class-only reason.
  const parserRow = summaryRow(dialog, 'parser-core 0')
  await expect(parserRow.locator('.ss-st')).toHaveText('skipped')
  await expect(parserRow.locator('.ss-code-row')).toContainText('E_PROJECT_UNAVAILABLE')
  await expect(parserRow.locator('.ss-code-row')).toContainText(
    'Locate the moved folder, or archive the project.',
  )
  // The available project was written: the run continued.
  await expect(summaryRow(dialog, 'sync-engine 1').locator('.ss-st')).toHaveText('written')
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)

  // OUT-020's keep, made observable: the skipped project's sync stamp
  // does not move — the header TOOLTIP carries the stamp fact ("Last
  // successful sync: never" for this never-synced fixture; the
  // sub-line itself is dominated by the unavailable marking, whose
  // precedence masks a stamp), pinned before and after the run so a
  // mutant stamping skipped rows reddens on the after-pin. The
  // partial attempt's note replaces the panel's stamp slot (§9.4
  // phase 4 step 4 — a partial moves the last-success time never).
  const titleOf = parserColumn
  await expect(titleOf).toHaveAttribute('title', /Last successful sync: never$/)
  await expect(parserColumn.locator('.proj-sub')).toHaveText('unavailable')
  await expect(page.locator('.sync-last')).toContainText('Last attempt: partial')
  await expect(titleOf).toHaveAttribute('title', /Last successful sync: never$/)
})

test('a scheme B file with invalid markers is skipped while the other projects are written (S7 alt, T-F4)', async ({
  page,
}) => {
  await page.goto('/')
  await removeDevGallery(page)
  // The staged world: parser-core 0 is scheme B now; its target file
  // fails the §9.4 phase 1 step 4 marker check. The mock's preflight
  // builds no file content (its recorded limit — "the build itself (no
  // library state)"), so the run answers
  // through the facade seam with the verdict fold the real pipeline
  // produces for a T-F4 world — the staged row skipped with its code,
  // the others written.
  await stageMockRow(page, 'parser-core 0', { scheme: 'B' })
  await stubSyncRunSkip(
    page,
    'parser-core 0',
    'E_MARKERS_INVALID',
    'the scheme B file has no valid marker pair',
  )

  await runButton(page).click()

  const dialog = summaryDialog(page)
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('.ss-run-badge')).toHaveText('partial')
  const parserRow = summaryRow(dialog, 'parser-core 0')
  await expect(parserRow.locator('.ss-st')).toHaveText('skipped')
  await expect(parserRow.locator('.ss-code-row')).toContainText('E_MARKERS_INVALID')
  await expect(parserRow.locator('.ss-code-row')).toContainText(
    'Paste a fresh marker block into the file (Copy marker block).',
  )
  // The staged scheme's own target spelling: the summary names the
  // file the run WOULD have written. Schemes A and B share the
  // `<root>/<base_name>` spelling (the staged row's base name is
  // AGENTS.md — the same file text a scheme A run answers), so this
  // pin reads the staged scheme through the path's shape, not a
  // scheme-B-only literal.
  await expect(parserRow.locator('.ss-file code')).toHaveText(
    '/home/dev/src/parser-core-0/AGENTS.md',
  )
  await expect(summaryRow(dialog, 'sync-engine 1').locator('.ss-st')).toHaveText('written')
  await expect(dialog.locator('.ss-count--written strong')).toHaveText('1')
  await expect(dialog.locator('.ss-count--skipped strong')).toHaveText('1')
})

test('a write error marks only that project: it keeps its old sync state while the others are written (S7 alt, OUT-020)', async ({
  page,
}) => {
  await page.goto('/')
  await removeDevGallery(page)
  await expect(
    page.locator('.grid-head .c-proj').filter({ hasText: 'parser-core 0' }).locator('.proj-sub'),
  ).toHaveText('modified externally')
  // The staged world: parser-core 0's write step fails (the phase-3
  // flag — the row-level error that stops one project, never the run),
  // and its fixture's external marking is cleared so the column is a
  // CLEAN never-synced column — OUT-020's keep then reads directly on
  // the sub-line: the failed row must still read "no sync yet" after
  // the run (a mutant that stamps failed rows reddens on it), with no
  // higher-ranked marking shadowing the slot.
  await stageMockRow(page, 'parser-core 0', { writeFails: true, externalChanged: false })

  await runButton(page).click()

  const dialog = summaryDialog(page)
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('.ss-run-badge')).toHaveText('partial')
  const parserRow = summaryRow(dialog, 'parser-core 0')
  await expect(parserRow.locator('.ss-st')).toHaveText('failed')
  await expect(parserRow.locator('.ss-code-row')).toContainText('E_WRITE_FAILED')
  await expect(parserRow.locator('.ss-code-row')).toContainText(
    'Run the sync again; if the file stays damaged, restore it from the backup in the data directory.',
  )
  await expect(summaryRow(dialog, 'sync-engine 1').locator('.ss-st')).toHaveText('written')
  await expect(dialog.locator('.ss-count--failed strong')).toHaveText('1')
  await expect(dialog.locator('.ss-count--written strong')).toHaveText('1')
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)

  // OUT-020's keep and move, the clean UI facts: the failed project
  // keeps its previous sync state — the never-synced note stands (its
  // stamp and hash moved never; the mock's failed arm touches no
  // flag); the written project cleared its fixture marking and carries
  // the run day's stamp (the form pin cannot pass on the old "target
  // deleted" marking — the value genuinely moved).
  await expect(
    page.locator('.grid-head .c-proj').filter({ hasText: 'parser-core 0' }).locator('.proj-sub'),
  ).toHaveText('no sync yet')
  await expect(
    page.locator('.grid-head .c-proj').filter({ hasText: 'sync-engine 1' }).locator('.proj-sub'),
  ).toHaveText(SUB_LINE_FORM)
  // The partial attempt's note replaces the stamp slot (§9.4 phase 4
  // step 4): no success happened in this run.
  await expect(page.locator('.sync-last')).toContainText('Last attempt: partial')
})
