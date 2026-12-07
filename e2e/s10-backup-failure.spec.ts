import { expect, test, type Page } from '@playwright/test'

import { stubSyncRunBackupFailure } from './sync-panel-seam'

// Spec §8 S10 (docs/spec.md ~621) — "Backup failure" — as §15.1's E2E
// row pins it (the T-F1 fault's UI half; §15.4's DoD row 11 checks the
// copy semantics backend-side through the integration battery):
// Playwright against the Vite dev server with a mocked IPC backend
// (D-007), the served S world.
//
// The real backend's backup failure is a REJECTION: `sync_run` answers
// the typed `E_BACKUP_FAILED` envelope whose field list IS BKP-005's
// (name and source path in `params`, the OS code and type in
// `details`, the composed cause line — src-tauri/src/sync_phase2.rs,
// "the caller hears the typed E_BACKUP_FAILED envelope"), journals the
// `sync.run_aborted` entry (S10's "cancel entry": error/error, the
// `sync_run` entity, the failing project in the project column), and
// aborts the run row with every non-skipped project `not_started`
// (D-138's P3-4 terminal-row ruling). The mock's `syncRun` documents
// the error abort as NOT modelled ("the stand-in has no Err path after
// its phase 0"), so the facade seam stands in for that documented
// answer shape (sync-panel-seam.ts's stubSyncRunBackupFailure — the
// producer's own literals, the same posture D-363's test plan records
// for the envelope battery). Everything the assertions read is the UI:
// the panel's error region rendering the envelope through
// AppErrorAlert (D-363's live surface — the seven BKP-005 answers,
// asserted on the VISIBLE rows: `toContainText` over the whole alert
// would match the collapsed envelope's JSON too), the unchanged stamps
// and pill (S10's success criterion — "no project file is changed";
// the phase-2 stop touches no row), the Activity window's abort entry
// (the journal the backend wrote), and the §10 remedy's own flow —
// fix the cause, retry, the alert clears and the run succeeds (§10's
// "A sync is idempotent, so running it again after fixing the cause is
// safe").
//
// One sentence of S10 stays outside this suite's reach ON PURPOSE:
// "the created copies are discarded" is phase 2's copy bookkeeping —
// the mock models no backups at all (its documented limit: "phase 2's
// backups" are not modelled; the rows' `backup_records` exist but no
// mock command writes them), so there are no copies to create or
// discard in this world. The discard semantics are T-F1's integration
// pin (the real pipeline's transaction), and the UI half of S10 — the
// detailed error, the untouched files, the log entry — is what this
// suite proves.

/** The clean column sub-line's display form (MAIN-028: day-month-time). */
const SUB_LINE_FORM = /^[A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} (AM|PM)$/

/** The panel's Run sync control (the ONE run entry, MAIN-024). */
function runButton(page: Page) {
  return page.locator('footer.syncbar').getByRole('button', { name: 'Run sync' })
}

/**
 * The producer's composed BKP-005 line for the served fixture row,
 * exactly as backup_failed_envelope formats it
 * (src-tauri/src/sync_phase2.rs): the project NAME, the source path,
 * the project's backups folder `<data>/backups/<id>__<slug>`, the
 * BackupError::CopyFailed Display, and the producer's own
 * recommendation suffix (deliberately NOT the localized §10 action
 * sentence — the two must not blur into one assertion).
 */
const PARSER_ROW_ID = '01a1f640-bc00-7a62-9b1c-47018753cec8'
const BACKUPS_FOLDER = `/home/dev/.local/share/pro.yepbro.eunomiasync/backups/${PARSER_ROW_ID}__parser-core-0`
const CAUSE_LINE =
  'project parser-core 0: backing up /home/dev/src/parser-core-0/AGENTS.md into ' +
  `${BACKUPS_FOLDER} failed: cannot write the backup copy ` +
  `${BACKUPS_FOLDER}/AGENTS.md.20261117T120000000Z.1a2b3c4d.bak: ` +
  'No space left on device (os error 28). ' +
  'Fix the cause from the error text and run the sync again.'

/** Removes the dev gallery (dev-server chrome overlapping the footer). */
async function removeDevGallery(page: Page): Promise<void> {
  const devGallery = page.locator('.dev-gallery')
  await devGallery.waitFor({ state: 'attached' })
  await devGallery.evaluate((element) => element.remove())
}

test('a backup failure shows the detailed error and changes no project file (S10 main)', async ({
  page,
}) => {
  await page.goto('/')
  await removeDevGallery(page)
  // The settled cold start — the facts the failure must not move.
  await expect(page.locator('.sync-counter')).toContainText('no projects with unsynced changes')
  await expect(page.locator('.sync-last')).toHaveCount(0)
  const engineBefore =
    (await page
      .locator('.grid-head .c-proj')
      .filter({ hasText: 'sync-engine 1' })
      .locator('.proj-sub')
      .textContent()) ?? ''

  // The backup of parser-core 0's copy fails (the phase-2 stop). The
  // stub answers with the producer's own literals (see the header).
  await stubSyncRunBackupFailure(page, 'parser-core 0')
  await runButton(page).click()

  // The detailed error (BKP-005's field list, D-363's live surface):
  // the panel's error region renders the envelope through
  // AppErrorAlert — asserted on the VISIBLE rows (the where dd, the
  // why dd, the composed Cause dd, the action dd): a whole-alert
  // toContainText would match the collapsed envelope's JSON too, and
  // the Cause row's tail must not stand in for the What-to-do row.
  const alert = page.locator('.sync-panel-error .app-error')
  await expect(alert).toBeVisible()
  await expect(alert.locator('.message')).toContainText('Running the sync')
  await expect(alert.locator('.message .title')).toContainText(
    'A backup could not be created or verified',
  )
  const whereRow = alert.locator('.facts dd').first()
  await expect(whereRow).toContainText('parser-core 0')
  await expect(whereRow).toContainText('/home/dev/src/parser-core-0/AGENTS.md')
  const whyRow = alert.locator('.facts dd').nth(1)
  await expect(whyRow).toContainText('E_BACKUP_FAILED — OS error 28 (CopyFailed)')
  // The dd rows take the parity pair (D-492: the visually-hidden name
  // span + the aria-hidden twin) — the AT name span carries the value
  // once, so it is the assertion's target (toHaveText over the dd
  // would read the doubled pair).
  await expect(alert.locator('.facts dd.cause .visually-hidden')).toHaveText(CAUSE_LINE)
  await expect(alert.locator('.facts dd').last().locator('.visually-hidden')).toHaveText(
    'Fix the cause described in the error and try again.',
  )
  await expect(alert.locator('.message .no-changes .visually-hidden')).toHaveText(
    'No project file was changed — the run stopped before the write step.',
  )

  // The stop happened before the write step: no summary window opened
  // (an aborted run never reached the §9.4 finish — the auto-open's
  // own gate), and the success criterion holds on the UI's facts: no
  // stamp slot appeared, the fixture stamps and the pill are exactly
  // where they were.
  await expect(page.locator('dialog[open]')).toHaveCount(0)

  // The on-demand path is the refusal's own second act (T-585,
  // MAIN-024's on-demand sentence — the run row the abort committed is
  // terminal, so the "Sync summary" button serves it without a
  // restart): the opener appears beside the untouched facts and opens
  // the window on THIS run — the badge renders the attempt's own
  // `aborted` word (D-357 reading 2). The auto-open absence above is
  // the same sentence's other half: the button's presence adds no
  // window of its own.
  const summaryOpener = page.locator('footer.syncbar').getByRole('button', { name: 'Sync summary' })
  await expect(summaryOpener).toBeVisible()
  await summaryOpener.click()
  const abortedSummary = page.getByRole('dialog', { name: 'Sync summary' })
  await expect(abortedSummary).toBeVisible()
  await expect(abortedSummary.locator('.ss-run-badge')).toHaveText('aborted')
  await abortedSummary.getByRole('button', { name: 'Close' }).click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)

  await expect(page.locator('.sync-last')).toHaveCount(0)
  const engineAfter =
    (await page
      .locator('.grid-head .c-proj')
      .filter({ hasText: 'sync-engine 1' })
      .locator('.proj-sub')
      .textContent()) ?? ''
  expect(engineAfter, 'the untouched project keeps its previous sync state').toBe(engineBefore)
  await expect(
    page.locator('.grid-head .c-proj').filter({ hasText: 'parser-core 0' }).locator('.proj-sub'),
  ).toHaveText('modified externally')
  await expect(page.locator('.sync-counter')).toContainText('no projects with unsynced changes')
  await expect(page.locator('.sync-counter .badge')).toHaveText('0')
})

test('the aborted run leaves the cancel entry in the log (S10: the log has a cancel entry)', async ({
  page,
}) => {
  await page.goto('/')
  await removeDevGallery(page)
  await stubSyncRunBackupFailure(page, 'parser-core 0')
  await runButton(page).click()
  await expect(page.locator('.sync-panel-error .app-error')).toBeVisible()

  // The journal the backend wrote: the Activity window lists the run's
  // abort entry — the Sync type group, the "Sync run aborted" action,
  // the failing project in the object column, the error result chip,
  // and the entry's §10 code chip (the window parses the Details::Failure
  // JSON's `code` — the third key of the journal entry this world
  // wrote, so the pin reads the entry's own facts through the UI).
  await page.getByRole('button', { name: 'Activity' }).click()
  const activity = page.getByRole('dialog', { name: 'Activity' })
  await expect(activity).toBeVisible()
  const abortRow = activity.locator('tbody tr').filter({ hasText: 'Sync run aborted' })
  await expect(abortRow).toHaveCount(1)
  await expect(abortRow.locator('.act-type')).toHaveText('Sync')
  await expect(abortRow.locator('.act-object')).toContainText('parser-core 0')
  await expect(abortRow.locator('.act-res')).toHaveText('error')
  await expect(abortRow.locator('.act-code')).toHaveText('E_BACKUP_FAILED')
})

test('retrying after the cause is fixed runs the sync and clears the alert (S10: the §10 remedy)', async ({
  page,
}) => {
  await page.goto('/')
  await removeDevGallery(page)
  // The failure answers ONCE; the retry falls through to the real run
  // (the cause is "fixed" — the stub's once arm is the fixed world).
  await stubSyncRunBackupFailure(page, 'parser-core 0', { once: true })

  await runButton(page).click()
  const alert = page.locator('.sync-panel-error .app-error')
  await expect(alert).toBeVisible()

  // The retried run: both projects written, the summary opens on the
  // finish, and the standing refusal cleared — an ok outcome clears
  // the alert (it must not outlive the run it described).
  await runButton(page).click()
  await expect(page.locator('.sync-panel-error')).toHaveCount(0)
  const summary = page.getByRole('dialog', { name: 'Sync summary' })
  await expect(summary).toBeVisible()
  await expect(summary.locator('.ss-run-badge')).toHaveText('success')
  await expect(
    summary.locator('tbody tr').filter({ hasText: 'parser-core 0' }).locator('.ss-st'),
  ).toHaveText('written')
  await summary.getByRole('button', { name: 'Close' }).click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)

  // The success moved the stamps (OUT-020) and the last-success slot:
  // the written rows' flags cleared, so parser-core 0's sub-line is a
  // clean stamp now (it was the fixture's "modified externally"
  // marking before the run — the retrying form pin cannot pass on
  // that text).
  await expect(page.locator('.sync-last')).toContainText('Last successful sync:')
  await expect(
    page.locator('.grid-head .c-proj').filter({ hasText: 'parser-core 0' }).locator('.proj-sub'),
  ).toHaveText(SUB_LINE_FORM)
  await expect(page.locator('.sync-counter')).toContainText('no projects with unsynced changes')
})
