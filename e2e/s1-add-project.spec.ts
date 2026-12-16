import { expect, test } from '@playwright/test'

import {
  stubAddManualNotARepo,
  stubAddManualRootOffer,
  stubAddManualWriteWarning,
  stubPickUnreadable,
  stubPickedFolder,
} from './project-flow-seam'

// Spec §8 S1 (docs/spec.md ~603) — "Adding a project by hand" — as the
// §15.1 E2E row and §15.4's DoD 1 pin it: Playwright against the Vite
// dev server with a mocked IPC backend (D-007). Every test here drives
// the SHELL's own entry, the toolbar "+ Add project" button (all three
// entries share the one useAddProjectFlow start), over the set S mock
// world: "parser-core 0" and "sync-engine 1" active (paths under
// /home/dev/src), "mobile-app 2" archived. The mock's deterministic
// pick answers /home/dev/repos/picked-project-<store size> — 3 on the
// cold world — so the main flow's created row is named
// "picked-project-3" (the name is the folder), its DB-042 label is
// "PICKED", and its D-29 color is the least-used palette member over
// the ACTIVE rows with the mock's documented first-member tie-break
// (D-108's stand-in limit): red and orange are taken, so "amber".
//
// The alternative paths split by what the mock can answer really:
// the duplicate arms run the mock's own path-key comparison (the pick
// is stood in at the facade seam so it names an existing row — the
// native folder dialog cannot run in a browser at all); the
// filesystem arms the mock does not model (`repoRootOffered`, the
// `E_NOT_A_REPO` rejection, the §6.9 write-access probe — the
// documented no-filesystem limits recorded on the AddProject
// showcase) are synthesized at the same seam with the exact wire
// shapes the real backend answers. See project-flow-seam.ts.
//
// The stubs are installed after the page has loaded: the seam's
// dynamic import resolves module URLs against the served document,
// which does not exist before the first navigation.

test('the toolbar entry adds the picked folder and opens Project settings (S1 main)', async ({
  page,
}) => {
  await page.goto('/')
  // The world's baseline: two active columns, three filter entries
  // ("All projects" + the two served actives). The pins make the
  // "appears" assertions below prove the ADD, not a pre-existing state.
  const columns = page.locator('.grid-head .c-proj')
  await expect(columns).toHaveCount(2)
  await expect(page.locator('select.filter option')).toHaveCount(3)

  await page.getByRole('button', { name: '+ Add project' }).click()

  // "Project settings" opens on the created row (the S1 tail: the
  // App.vue opener maps the wire answer onto the window's payload).
  const settings = page.getByRole('dialog', { name: 'Project settings' })
  await expect(settings).toBeVisible()
  // The entry's fields carry the created row's derived facts: the name
  // from the folder and the DB-042 label (the first six code points,
  // upper-cased first).
  await expect(settings.getByLabel('Name', { exact: true })).toHaveValue('picked-project-3')
  await expect(settings.getByLabel('Label', { exact: true })).toHaveValue('PICKED')
  // The color by D-29: exactly one palette member is assigned — the
  // least-used one over the active rows (amber, per the header's
  // derivation; a no-color mutant leaves nothing checked here).
  await expect(settings.locator('input[name="ps-color"]:checked')).toHaveAttribute(
    'aria-label',
    'Amber',
  )
  // The default write settings from §6.5: scheme A, AGENTS.md.
  await expect(settings.locator('.ps-scheme input[value="A"]')).toBeChecked()
  await expect(settings.getByLabel('Base file name')).toHaveValue('AGENTS.md')
  // The read-only facts: the picked path and the manual origin.
  await expect(settings.locator('.ps-path')).toHaveText('/home/dev/repos/picked-project-3')
  await expect(settings.locator('.ps-readonly')).toContainText('Manual')

  // Success criterion: the project is visible as a matrix column —
  // appended after the served pair, with its label, name and the
  // assigned color rendered.
  await expect(columns).toHaveCount(3)
  const added = columns.nth(2)
  await expect(added.locator('.proj-label')).toHaveText('PICKED')
  await expect(added.locator('.proj-name')).toHaveText('picked-project-3')
  const background = await added
    .locator('.proj-color')
    .evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(background, 'the column renders the assigned color').not.toBe('rgba(0, 0, 0, 0)')
  // The toolbar's filter serves the new active column too.
  await expect(page.locator('select.filter option')).toHaveCount(4)
  await expect(
    page.locator('select.filter option').filter({ hasText: 'picked-project-3' }).first(),
  ).toBeAttached()
})

test('adding a path that is already tracked shows the duplicate notice and adds nothing (S1 alt)', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(2)
  // The pick stands in naming an ACTIVE row's exact path — the mock's
  // own duplicate check (the path-key comparison project_add_manual
  // really runs) classifies the attempt, not a stub answer.
  await stubPickedFolder(page, '/home/dev/src/parser-core-0')

  await page.getByRole('button', { name: '+ Add project' }).click()

  // The duplicate message names the existing project and states the
  // no-change guarantee (the S1 alt's "a message is shown").
  const notice = page.getByRole('dialog', { name: 'Project already tracked' })
  await expect(notice).toBeVisible()
  await expect(notice).toContainText('"parser-core 0" is already tracked')
  await expect(notice).toContainText('Nothing was changed.')
  await notice.getByRole('button', { name: 'Close' }).click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)

  // Nothing followed: the columns are exactly the served pair, and the
  // region stays clean (the duplicate outcome is not an error).
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(2)
  await expect(page.locator('select.filter option')).toHaveCount(3)
  await expect(page.locator('.add-flow-region')).toHaveCount(0)
})

test('adding the folder of an archived project offers the restore, and restoring returns the column (S1 alt)', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(2)
  await expect(page.locator('select.filter option')).toHaveCount(3)
  // The pick names the ARCHIVED fixture row's path — the mock's
  // archived-duplicate arm answers with the row the restore offer
  // consumes (DB-015's surface).
  await stubPickedFolder(page, '/home/dev/src/mobile-app-2')

  await page.getByRole('button', { name: '+ Add project' }).click()
  const offer = page.getByRole('dialog', { name: 'Restore project' })
  await expect(offer).toBeVisible()
  await expect(offer).toContainText('"mobile-app 2" will be restored')

  // The refusal arm: cancelling restores nothing — the project stays
  // archived (absent from the active columns and the filter).
  await offer.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(2)
  await expect(page.locator('select.filter option')).toHaveCount(3)

  // The confirmed arm: the restore runs project_restore, the columns
  // refresh, and the project returns as an ACTIVE matrix column — the
  // S1 success criterion over the restored row.
  await page.getByRole('button', { name: '+ Add project' }).click()
  await expect(page.getByRole('dialog', { name: 'Restore project' })).toBeVisible()
  await page
    .getByRole('dialog', { name: 'Restore project' })
    .getByRole('button', { name: 'Restore' })
    .click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(3)
  await expect(page.locator('.grid-head .c-proj').nth(2).locator('.proj-name')).toHaveText(
    'mobile-app 2',
  )
  await expect(page.locator('select.filter option')).toHaveCount(4)
  await expect(
    page.locator('select.filter option').filter({ hasText: 'mobile-app 2' }).first(),
  ).toBeAttached()
  await expect(page.locator('.add-flow-region')).toHaveCount(0)
})

test('the repository-root offer: cancelling adds nothing, confirming adds the root (S1 alt)', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(2)
  // The mock has no filesystem to resolve a repository root, so the
  // offer arm is synthesized at the facade seam (the recorded reading):
  // every unflagged attempt answers repoRootOffered with the picked
  // folder's parent as the offered root; the CONFIRMED retry falls
  // through to the real mock add, so the confirmed arm's row, refresh
  // and settings tail are all real behavior.
  await stubAddManualRootOffer(page)

  await page.getByRole('button', { name: '+ Add project' }).click()
  const offer = page.getByRole('dialog', { name: 'Add the repository root?' })
  await expect(offer).toBeVisible()
  // The sentence pins WHICH folder the offer names as the root: the
  // interpolated "at \"{root}\"" clause is falsifiable where a bare
  // root-substring pin would not be (the root is a prefix of the
  // picked path, so the picked path's presence implies it).
  await expect(offer).toContainText('is inside the repository at "/home/dev/repos"')

  // Cancel: nothing was added (the wire contract's own guarantee —
  // the offer writes nothing), the flow ends silently.
  await offer.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(2)
  await expect(page.locator('select.filter option')).toHaveCount(3)
  await expect(page.locator('.add-flow-region')).toHaveCount(0)

  // Confirm: the SAME picked path is re-sent with the flag (the wire
  // contract's D-100 rule), the add lands, and the full S1 tail runs —
  // the column appears and Project settings opens on the created row.
  await page.getByRole('button', { name: '+ Add project' }).click()
  await page
    .getByRole('dialog', { name: 'Add the repository root?' })
    .getByRole('button', { name: 'Add repository root' })
    .click()
  const settings = page.getByRole('dialog', { name: 'Project settings' })
  await expect(settings).toBeVisible()
  await expect(settings.getByLabel('Name', { exact: true })).toHaveValue('picked-project-3')
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(3)
  await expect(page.locator('select.filter option')).toHaveCount(4)
})

test('a folder that is not a Git repository surfaces the region error and adds nothing (S1 alt)', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(2)
  // The `.git` check's outright failure: the command rejects with the
  // typed envelope (synthesized at the seam — the mock cannot model a
  // non-repository folder). The stub echoes the path the command
  // RECEIVED, so the Where pin is the app's own fact, not a staged
  // literal. The flow surfaces the refusal in the ONE region alert:
  // the catalog title, the Where path, the Why code.
  await stubAddManualNotARepo(page)

  await page.getByRole('button', { name: '+ Add project' }).click()

  const region = page.locator('.add-flow-region')
  await expect(region).toBeVisible()
  await expect(region).toContainText('The selected folder is not a Git repository')
  await expect(region).toContainText('E_NOT_A_REPO')
  await expect(region).toContainText('/home/dev/repos/picked-project-3')
  // No window opened, nothing followed the refusal.
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(2)
  await expect(page.locator('select.filter option')).toHaveCount(3)
})

test('a folder that cannot be read surfaces the region error and adds nothing (S1 alt: no read rights)', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(2)
  // S1's "no read rights" on the add path: the real command refuses
  // an unreadable picked folder with the typed E_PROJECT_UNAVAILABLE
  // and the OS facts (D-090's "could not check" is not "not a repo")
  // BEFORE anything is added — a distinct surface from the §6.9
  // write-access warning, which adds the project and warns about the
  // future target file. Synthesized at the seam (the refusal needs a
  // filesystem the mock does not model), echoing the received path.
  await stubPickUnreadable(page)

  await page.getByRole('button', { name: '+ Add project' }).click()

  const region = page.locator('.add-flow-region')
  await expect(region).toBeVisible()
  await expect(region).toContainText('The project folder cannot be reached')
  await expect(region).toContainText('E_PROJECT_UNAVAILABLE')
  await expect(region).toContainText('/home/dev/repos/picked-project-3')
  // The OS facts ride the Why row — both of them: the code plus the
  // OS code and kind the hint quotes ("E_PROJECT_UNAVAILABLE — OS
  // error 13 (PermissionDenied)").
  await expect(region).toContainText('OS error 13')
  await expect(region).toContainText('(PermissionDenied)')
  // The OS facts' full wire record: the os_message the real producer
  // fills (the io error's Display text) rides the collapsed envelope's
  // JSON — addressed on `.envelope` itself, because the envelope is part
  // of the alert's text and a whole-region pin could not tell the two
  // surfaces apart. The visible `.facts` rows keep the envelope-only
  // rule (AppErrorAlert.vue: only E_BACKUP_FAILED surfaces os_message),
  // so the text must NOT appear there.
  await expect(region.locator('.envelope')).toContainText(
    '"os_message": "Permission denied (os error 13)"',
  )
  await expect(region.locator('.facts')).not.toContainText('Permission denied (os error 13)')
  // No window opened, nothing was added.
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(2)
  await expect(page.locator('select.filter option')).toHaveCount(3)
})

test('a folder without write rights adds with the region warning (S1 alt)', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(2)
  // The §6.9 write-access probe's refusal rides the ADDED answer (the
  // project IS tracked; its folder refuses writes — synthesized at the
  // seam, the real probe is filesystem work). S1's "no read rights"
  // arm has two surfaces: this is the write-side one (the pick-time
  // unreadable refusal is the preceding test's). The add completes:
  // the column lands, Project settings opens, and the region shows the
  // warning naming the project and its consequence.
  await stubAddManualWriteWarning(page)

  await page.getByRole('button', { name: '+ Add project' }).click()

  const warning = page.locator('p.add-warning')
  await expect(warning).toBeVisible()
  await expect(warning).toContainText(
    '"picked-project-3" was added, but the folder is not writable — sync will fail until the write rights are fixed.',
  )
  // The add itself landed: the column and the settings tail are the
  // successful add's facts, the warning rides beside them.
  await expect(page.locator('.grid-head .c-proj')).toHaveCount(3)
  await expect(page.locator('select.filter option')).toHaveCount(4)
  const settings = page.getByRole('dialog', { name: 'Project settings' })
  await expect(settings).toBeVisible()
  await expect(settings.getByLabel('Name', { exact: true })).toHaveValue('picked-project-3')
})
