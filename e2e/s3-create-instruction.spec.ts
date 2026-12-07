import { expect, test, type Locator } from '@playwright/test'
import {
  cellFor,
  cellCheckbox,
  cellSelect,
  openSettledShell,
  PARSER_CORE,
  rowByName,
  STATE,
} from './s3-s6-helpers'

// T-225, spec scenario S3 (§8, ~line 607): "Creating an instruction and
// assigning it. Main: 'New instruction', name and text, pick a section,
// save, check the project cells. Alt: validation errors, duplicate
// name, reserved marker in the text. Success: the assignment is in the
// DB right away, files are not changed, the project became dirty."
//
// The world is set S on port 1420 (playwright.config.ts pins
// VITE_IPC_FIXTURES=s); every test's fresh context re-seeds the mock
// store cold. The served facts this suite pins:
//
// - MAIN: the create dialog (LIB-002's create mode — the toolbar's
//   "+ New instruction") carries the Section select; with set S's one
//   heading ("Project rules 0", the only heading — level 6, hence the
//   preselection's "first heading" fallback arm) the preselection IS
//   that heading, and the
//   picked id rides instruction_create's `section` parameter (D-188) —
//   the row lands at that section's end, which for set S's last
//   section is the end of the tree (the row renders right after the
//   section's previous last item, "Use pnpm 10"). The save closes the
//   window only on success (a refusal maps to its field and the window
//   stays open). The assignment then rides the cell checkbox's
//   MAIN-001 toggle: the cell and the row's project-label strip
//   (LIB-001) update from the store fold right away — the "in the DB
//   right away" half as far as a browser can observe it.
// - Success's dirty/file halves and the mock world's honest limit: the
//   project's dirty verdict is the backend recalculation service's
//   derivation over the stored build hash (DB-020/DB-021); the mock
//   layer has no hashes and no assignment or library command flips the
//   flag (the documented stand-in limit — the flip's derivation input
//   is absent), so a served world cannot SHOW the dirty flip — that
//   fact stays with §15.1's Rust-side integration level. What a
//   browser CAN observe, and what the main test pins,
//   is the file half and the immediacy: an assignment operation starts
//   no sync run (no progress region, no last-sync stamp — the app's
//   OUT-011 face) and the stored facts render without any sync.
//
// Every assertion pins concrete served behavior (project rule 4); the
// mutation checks this suite survived are recorded in the task report.

/** The section select of the open create dialog. */
function sectionSelect(dialog: Locator): Locator {
  return dialog.locator('select.ps-select')
}

test('S3 main: create an instruction in a section, assign it to a project, the cells check out', async ({
  page,
}) => {
  await openSettledShell(page)

  // The user's entry: the toolbar's "+ New instruction" (LIB-002's
  // create dialog).
  await page.getByRole('button', { name: 'New instruction' }).click()
  const dialog = page.locator('dialog[open]')
  await expect(dialog.getByRole('heading', { name: 'New instruction' })).toBeVisible()

  // "Pick a section" (S3's step): set S serves exactly one heading
  // ("Project rules 0", level 6), so the select shows it preselected
  // (the preselection rule: the first level-2 heading, else the first
  // heading — with one heading that heading) and picking it is picking
  // the only option — the pick is explicit anyway, the send carries
  // the heading id either way.
  const section = sectionSelect(dialog)
  await expect(section).not.toBeDisabled()
  await expect(section.locator('option')).toHaveCount(1)
  // The option's label is the heading title indented by its level —
  // the title itself is the pinned fact (the indent depth is the
  // heading row's own concern).
  await expect(section.locator('option')).toContainText('Project rules 0')
  await section.selectOption({ index: 0 })

  // Name and text (S3's inputs).
  await dialog.getByLabel('Instruction name').fill('Review checklist')
  await dialog.getByLabel('Variant text (Markdown)').fill('Check the review list before hand-off.')

  // Save: the dialog closes ONLY on success (a refusal would map to a
  // field and keep it open — the alt test pins that arm).
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()

  // The project cells (S3's "check the project cells"): the new
  // instruction renders at the picked section's end — right after the
  // section's previous last item ("Use pnpm 10"; for set S's only,
  // last section that is the tree's end). The relative placement is
  // the fact, not an absolute row number that would couple the pin to
  // the fixture's row count.
  const previousLast = rowByName(page, 'Use pnpm 10')
  const created = rowByName(page, 'Review checklist')
  await expect(created).toBeVisible()
  const previousIndex = await previousLast.getAttribute('aria-rowindex')
  const createdIndex = await created.getAttribute('aria-rowindex')
  expect(Number(createdIndex)).toBe(Number(previousIndex) + 1)

  // Assign to parser-core 0 (MAIN-001's toggle): the assignment_set
  // send is the checkbox's click; the fold lands the served facts.
  const cell = cellFor(page, 'Review checklist', PARSER_CORE)
  await cellCheckbox(cell).click()
  await expect(cellCheckbox(cell)).toHaveAccessibleName(
    `Review checklist — parser-core 0: ${STATE.main}`,
  )
  // The box itself is true to the store: the live checkedness (what
  // the checkmark renders) follows the fold, not the click's
  // canceled-activation ghost (the MatrixCell settle re-true).
  await expect(cellCheckbox(cell)).toBeChecked()
  // The select's main arm is the synthetic option whose VALUE is the
  // empty string (the wire's null active-main selector — the T-174
  // sentinel); its LABEL is the pinned "Main".
  await expect(cellSelect(cell)).toHaveValue('')

  // "In the DB right away": the store's served label strip (LIB-001 —
  // "colored labels of the projects where at least one variant is
  // assigned") names the project the moment the write folded, without
  // any sync in between.
  await expect(created.locator('.row-labels .proj-chip')).toHaveCount(1)
  await expect(created.locator('.row-labels .proj-chip')).toHaveAccessibleName('parser-core 0')

  // "Files are not changed": an assignment operation starts no sync —
  // no last-sync stamp exists (the world's cold start is untouched by
  // library work) and the panel stays at rest. The served dirty flip
  // itself is the backend service's derivation the mock cannot show —
  // see this file's header.
  await expect(page.locator('.sync-last')).toHaveCount(0)
  await expect(page.locator('.sync-progress')).toBeHidden()
  await expect(page.getByRole('button', { name: 'Run sync' })).toBeEnabled()
})

test('S3 alt: the live validation marks the fields and a refused save changes nothing', async ({
  page,
}) => {
  await openSettledShell(page)
  await page.getByRole('button', { name: 'New instruction' }).click()
  const dialog = page.locator('dialog[open]')
  await expect(dialog.getByRole('heading', { name: 'New instruction' })).toBeVisible()

  const nameInput = dialog.getByLabel('Instruction name')
  const textField = dialog.getByLabel('Variant text (Markdown)')
  const nameError = dialog.locator('.ps-error').filter({ hasText: 'instruction name' })
  const textError = dialog.locator('.ps-error').filter({ hasText: 'reserved marker' })

  // Duplicate name, case-insensitive among the visible instructions
  // (§6.9): the live verdict marks the field as the user types —
  // aria-invalid plus the rule text (LIB-002).
  await nameInput.fill('RUN THE LINTER 4')
  await expect(nameInput).toHaveAttribute('aria-invalid', 'true')
  await expect(
    dialog.locator('.ps-error').filter({ hasText: 'already carries this name' }),
  ).toBeVisible()

  // Empty name: the range rule (1–200 characters) speaks instead.
  await nameInput.fill('')
  await expect(nameInput).toHaveAttribute('aria-invalid', 'true')
  await expect(nameError).toBeVisible()

  // Reserved marker in the text (DB-016): the live verdict names the
  // offending line — the same walk the refusal's line number uses.
  // The draft here puts the marker on the third line.
  await textField.fill('Real text.\n\n<!-- EUNOMIASYNC:BEGIN -->')
  await expect(textField).toHaveAttribute('aria-invalid', 'true')
  await expect(textError).toContainText('(3)')

  // The verdicts never gate the send (the backend is the save
  // authority) — so Save goes to the wire and comes back refused: the
  // dialog stays open, the refusal maps to its field, and no row is
  // created. (The name is empty, the text carries the marker: the
  // name refusal is the wire's own order — §6.9 first.) The row
  // lookup is case-sensitive on purpose: the duplicate check is
  // case-INSENSITIVE, and the uppercase draft must not have created a
  // twin of the seeded "Run the linter 4".
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeVisible()
  await expect(nameError).toBeVisible()
  await expect(rowByName(page, /^RUN THE LINTER 4$/)).toHaveCount(0)

  // Fixing the name is not enough while the marker stands: the text
  // refusal is the mapped E_CONTENT_RESERVED, the window stays open.
  await nameInput.fill('Broken draft')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeVisible()
  await expect(textError).toBeVisible()
  await expect(rowByName(page, 'Broken draft')).toHaveCount(0)

  // Leaving the refused draft: Cancel over a dirty form opens the
  // unsaved-changes confirmation (UI-003); Discard drops the draft and
  // closes the window — still no row in the matrix.
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  const guard = page
    .locator('dialog[open]')
    .filter({ has: page.getByRole('heading', { name: 'Unsaved changes' }) })
  await expect(guard).toBeVisible()
  await guard.getByRole('button', { name: 'Discard' }).click()
  await expect(dialog).toBeHidden()
  await expect(rowByName(page, 'Broken draft')).toHaveCount(0)
})
