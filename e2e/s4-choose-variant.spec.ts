import { expect, test, type Locator } from '@playwright/test'
import {
  addVariant,
  cellCheckbox,
  cellSelect,
  closeEditorClean,
  cellFor,
  openRowEditor,
  openSettledShell,
  PARSER_CORE,
  STATE,
  SYNC_ENGINE,
} from './s3-s6-helpers'

// T-225, spec scenario S4 (§8, ~line 609): "Choosing a variant. Main:
// open the variant list in a cell, pick a variant. Alt: the variant is
// empty, the variant was deleted by another action (the list
// refreshes). Success: other projects are not affected."
//
// The world is set S on port 1420; every test's fresh context re-seeds
// the mock store cold. Set S seeds every instruction with exactly one
// variant ("Main"), so the row under test — "Run the linter 9",
// assigned to sync-engine 1 — gains its alternatives through the
// editor's own Add flow (LIB-017, the same surface a user drives);
// that setup is part of the scenario, not a fixture bypass.
//
// The pins:
// - MAIN: the inline select (MAIN-001's variant picker, the T-174
//   send) offers the served variants; picking one sends
//   `assignment_set` with that variant and the cell announces
//   "Assigned, variant {name}". The SAME instruction's cell in the
//   other project keeps its main assignment — MAIN-005/LIB-018's "a
//   project can have only one variant, and another project's choice is
//   untouched" — which is the scenario's success criterion read from
//   the one other served column.
// - ALT empty: an empty variant CAN be assigned (LIB-014/015): the
//   cell renders the empty arm — the dashed select and the
//   "Assigned, empty variant" label.
// - ALT deleted by another action: deleting the assigned variant in
//   the editor (the confirmed LIB-023 flow — its dialog names the
//   affected projects, the assignments move to the main variant)
//   leaves the matrix cell flipped to main with the deleted option
//   GONE from the select: the list is the served row's own facts, and
//   the same store fold that follows the deletion re-trues the cell
//   (the T-174 contract's "a variant deleted by another action leaves
//   the list refreshed").

const INSTRUCTION = 'Run the linter 9'

/** Assigns the instruction to parser-core 0 (the click-assign arm),
 *  turning the row into the two-assignment world the success criterion
 *  needs. */
async function assignToParserCore(page: import('@playwright/test').Page): Promise<void> {
  const cell = cellFor(page, INSTRUCTION, PARSER_CORE)
  await cellCheckbox(cell).click()
  await expect(cellCheckbox(cell)).toHaveAccessibleName(
    `${INSTRUCTION} — parser-core 0: ${STATE.main}`,
  )
}

/** Asserts a cell shows the named variant (or main — the main arm's
 *  option value is the synthetic empty string, the wire's null
 *  selector, D-318's sentinel). */
async function expectVariantCell(
  cell: Locator,
  project: string,
  variantOption: string,
  stateLabel: string,
): Promise<void> {
  await expect(cellCheckbox(cell)).toHaveAccessibleName(
    `${INSTRUCTION} — ${project}: ${stateLabel}`,
  )
  await expect(cellSelect(cell)).toHaveValue(variantOption)
}

test('S4 main: picking a variant in one cell leaves the other project on the main variant', async ({
  page,
}) => {
  await openSettledShell(page)

  // Setup: both projects assign the instruction (main), and the row
  // gains an alternative through the editor's Add flow.
  await assignToParserCore(page)
  const editor = await openRowEditor(page, INSTRUCTION)
  await addVariant(editor, 'copy', 'Variant 1')
  await closeEditorClean(editor)

  // The variant list in the cell (S4's "open the variant list"): the
  // synthetic main option (value ""), the served row's own options —
  // the main variant row included (three options: the synthetic arm +
  // Main + the created alternative).
  const syncCell = cellFor(page, INSTRUCTION, SYNC_ENGINE)
  const options = cellSelect(syncCell).locator('option')
  await expect(options.filter({ hasText: 'Variant 1' })).toHaveCount(1)
  await expect(options).toHaveCount(3)

  // Pick the variant (S4's main act): the change sends assignment_set
  // with the variant; the fold re-trues the select from the served
  // facts.
  await cellSelect(syncCell).selectOption('Variant 1')
  await expectVariantCell(syncCell, 'sync-engine 1', 'Variant 1', STATE.variant('Variant 1'))

  // The success criterion: the other project is not affected —
  // parser-core 0 keeps the main variant, its select un-moved (the
  // main arm's value is the synthetic empty string).
  await expectVariantCell(cellFor(page, INSTRUCTION, PARSER_CORE), 'parser-core 0', '', STATE.main)
})

test('S4 alt: an empty variant can be assigned and the cell shows the empty arm', async ({
  page,
}) => {
  await openSettledShell(page)

  const editor = await openRowEditor(page, INSTRUCTION)
  await addVariant(editor, 'empty', 'Variant 1')
  await closeEditorClean(editor)

  const syncCell = cellFor(page, INSTRUCTION, SYNC_ENGINE)
  await cellSelect(syncCell).selectOption('Variant 1')

  // LIB-014/015: the empty assignment is legal and SHOWN as such — the
  // empty arm's label and the dashed select (§11.2 row 6).
  await expectVariantCell(syncCell, 'sync-engine 1', 'Variant 1', STATE.empty)
  await expect(cellSelect(syncCell)).toHaveClass(/variant-select--empty/)
})

test('S4 alt: deleting the assigned variant flips the cell to main and refreshes the list', async ({
  page,
}) => {
  await openSettledShell(page)

  // Setup: a fresh alternative, assigned in sync-engine 1.
  const editor = await openRowEditor(page, INSTRUCTION)
  await addVariant(editor, 'copy', 'Variant 1')
  await closeEditorClean(editor)
  const syncCell = cellFor(page, INSTRUCTION, SYNC_ENGINE)
  await cellSelect(syncCell).selectOption('Variant 1')
  await expectVariantCell(syncCell, 'sync-engine 1', 'Variant 1', STATE.variant('Variant 1'))

  // "Deleted by another action": the editor's confirmed delete (the
  // dialog names the affected-project count — one cell holds the
  // variant).
  const editorAgain = await openRowEditor(page, INSTRUCTION)
  await editorAgain.locator('.ie-variant-item', { hasText: 'Variant 1' }).click()
  await editorAgain.getByRole('button', { name: 'Delete variant — Variant 1' }).click()
  const confirm = page
    .locator('dialog[open]')
    .filter({ has: page.getByRole('heading', { name: 'Delete variant' }) })
  await expect(confirm).toBeVisible()
  // LIB-023's dialog fact: the assignments move to the main variant,
  // and the count names the affected projects.
  await expect(confirm).toContainText('Its assignments move to the main variant')
  await expect(confirm).toContainText('1 project is affected.')
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(confirm).toBeHidden()
  await closeEditorClean(editorAgain)

  // The list refreshed: the deleted option is gone and the cell — the
  // assignment moved with the deletion — shows the main variant again.
  const options = cellSelect(syncCell).locator('option')
  await expect(options.filter({ hasText: 'Variant 1' })).toHaveCount(0)
  await expectVariantCell(syncCell, 'sync-engine 1', '', STATE.main)
})
