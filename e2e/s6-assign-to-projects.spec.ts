import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  addVariant,
  cellCheckbox,
  cellSelect,
  closeEditorClean,
  cellFor,
  openRowEditor,
  openSettledShell,
  PARSER_CORE,
  rowByName,
  STATE,
  SYNC_ENGINE,
} from './s3-s6-helpers'

// T-225, spec scenario S6 (§8, ~line 613): "Adding an instruction to
// several projects at once. Main: select rows, 'Assign to projects…',
// check the projects, confirm. Alt: a project that is already assigned
// is not duplicated; if a project already has another variant of this
// instruction, the variant is not replaced, and the project is shown
// in an 'already assigned' warning. Success: one transaction."
//
// The world is set S on port 1420; every test's fresh context re-seeds
// the mock store cold. The flow is the toolbar's bulk assignment
// (§7.4, T-183/D-347): the row checkboxes feed the ui owner's
// selection, the "Assign to projects…" button appears with it, the
// multi-select window checks projects (a single selected row adds the
// variant block), and the apply arm derives the plan — the
// `none`-cell pairs are the affected count, the variant-backed pairs
// the "already assigned" projection (MAIN-007: bulk never touches
// custom cells; they enter neither). ≥ 10 affected pairs pass through
// the shared confirmation (UI-010); fewer go direct.
//
// The readings this suite pins (DECISIONS.md, the task's entry):
// - "Confirm" is the ≥10 arm's dialog in the main flow (the mock-up's
//   bulk-confirm step) — with set S's 11 visible instructions the
//   seven-row × two-project plan is 14 affected pairs, past the
//   threshold; the count line names the number and the confirm send
//   carries exactly the snapshot plan.
// - "One transaction" is observable as the one confirmed act landing
//   every pair together (one store fold serves all 14 cells); the
//   one-wire-call SHAPE is pinned at the unit level (the mock battery
//   over `assignments_bulk`), not re-asserted here.
// - The already-assigned projection names PROJECTS (D-347 reading 8):
//   the notice lists each project that holds a variant-backed
//   assignment of a selected instruction, deduped; the wire's
//   per-pair `already_assigned` rows are the unit battery's facts.

const BOTH_PROJECTS_UNASSIGNED = [
  'Follow the style guide 2',
  'Document public APIs 3',
  'Run the linter 4',
  'Follow the style guide 5',
  'Write tests first 6',
  'Document public APIs 7',
  'Respect the schema 8',
]

/** Selects one row (the row-selection checkbox — "Select row: {name}",
 *  the `.c-check` cell's input, distinct from the assignment cells'
 *  own checkboxes). A click only — the selection's settled fact is the
 *  caller's assertion (the toolbar chip). */
async function selectRow(page: Page, instruction: string): Promise<void> {
  await rowByName(page, instruction)
    .getByRole('checkbox', { name: `Select row: ${instruction}` })
    .click()
}

/** The bulk multi-select window, opened the user's way. */
async function openBulkDialog(page: Page): Promise<Locator> {
  await page.locator('#bulk-assign-btn').click()
  const dialog = page
    .locator('dialog[open]')
    .filter({ has: page.getByRole('heading', { name: 'Assign to projects' }) })
  await expect(dialog).toBeVisible()
  return dialog
}

/** Checks one project in the multi-select by its row label. */
async function checkProject(dialog: Locator, project: string): Promise<void> {
  await dialog
    .locator('label.bulk-row')
    .filter({ hasText: project })
    .locator('input[type="checkbox"]')
    .check()
}

/** The toolbar's already-assigned notice (the S6 Alt warning). */
function bulkNotice(page: Page): Locator {
  return page.locator('p.add-warning[role="status"]')
}

test('S6 main: seven rows to two projects pass the confirm and land in one act', async ({
  page,
}) => {
  await openSettledShell(page)

  for (const instruction of BOTH_PROJECTS_UNASSIGNED) {
    await selectRow(page, instruction)
  }
  await expect(page.locator('.selected-chip')).toContainText('7 rows selected')
  await expect(page.locator('#bulk-assign-btn')).toBeVisible()

  const dialog = await openBulkDialog(page)
  await checkProject(dialog, 'parser-core 0')
  await checkProject(dialog, 'sync-engine 1')
  // No single row rides, so the variant block is absent (the payload's
  // contract): the send is the main variant by construction.
  await expect(dialog.locator('.bulk-variants')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Apply' }).click()

  // ≥ 10 affected pairs: the shared confirmation stands between — the
  // count line names the whole plan (7 rows × 2 projects).
  const confirm = page
    .locator('dialog[open]')
    .filter({ has: page.getByRole('heading', { name: 'Bulk change' }) })
  await expect(confirm).toBeVisible()
  await expect(confirm).toContainText('the main variant will be assigned in 14 assignments')
  await confirm.getByRole('button', { name: 'Continue' }).click()
  await expect(confirm).toBeHidden()

  // One transaction, read from the cells: every pair of the plan is
  // assigned to the main variant once the fold lands — one store
  // update serves the whole selection.
  for (const instruction of BOTH_PROJECTS_UNASSIGNED) {
    for (const [columnIndex, project] of [
      [PARSER_CORE, 'parser-core 0'],
      [SYNC_ENGINE, 'sync-engine 1'],
    ] as const) {
      await expect(cellCheckbox(cellFor(page, instruction, columnIndex))).toHaveAccessibleName(
        `${instruction} — ${project}: ${STATE.main}`,
      )
    }
  }
  // Nothing was already assigned, so the warning stays silent.
  await expect(bulkNotice(page)).toHaveCount(0)
})

test('S6 alt: an already-assigned project is not duplicated and lands in the warning', async ({
  page,
}) => {
  await openSettledShell(page)

  // "Follow the style guide 2" is unassigned everywhere;
  // "Document public APIs 0" already holds a main assignment in
  // parser-core 0 (set S's seed).
  await selectRow(page, 'Follow the style guide 2')
  await selectRow(page, 'Document public APIs 0')

  const dialog = await openBulkDialog(page)
  await checkProject(dialog, 'parser-core 0')
  await dialog.getByRole('button', { name: 'Apply' }).click()

  // One affected pair (< 10): the send goes direct, no confirmation.
  const confirm = page.locator('dialog[open]').filter({
    has: page.getByRole('heading', { name: 'Bulk change' }),
  })
  await expect(confirm).toHaveCount(0)

  // The new pair landed; the already-assigned pair kept its state —
  // not duplicated, not replaced.
  await expect(
    cellCheckbox(cellFor(page, 'Follow the style guide 2', PARSER_CORE)),
  ).toHaveAccessibleName('Follow the style guide 2 — parser-core 0: Assigned, main variant')
  await expect(
    cellCheckbox(cellFor(page, 'Document public APIs 0', PARSER_CORE)),
  ).toHaveAccessibleName(`Document public APIs 0 — parser-core 0: ${STATE.main}`)
  // The other project's cells stayed out of the send entirely.
  await expect(
    cellCheckbox(cellFor(page, 'Follow the style guide 2', SYNC_ENGINE)),
  ).toHaveAccessibleName(`Follow the style guide 2 — sync-engine 1: ${STATE.none}`)
  // The warning names the project that was already assigned.
  await expect(bulkNotice(page)).toBeVisible()
  await expect(bulkNotice(page)).toContainText('Already assigned (left unchanged): parser-core 0')
})

test('S6 alt: a project holding another variant keeps it and the warning names the project', async ({
  page,
}) => {
  await openSettledShell(page)

  // Setup: "Run the linter 9" (main→sync-engine 1) gains an
  // alternative, and its sync-engine cell moves to that variant.
  const editor = await openRowEditor(page, 'Run the linter 9')
  await addVariant(editor, 'copy', 'Variant 1')
  await closeEditorClean(editor)
  const syncCell = cellFor(page, 'Run the linter 9', SYNC_ENGINE)
  await cellSelect(syncCell).selectOption('Variant 1')
  await expect(cellCheckbox(syncCell)).toHaveAccessibleName(
    `Run the linter 9 — sync-engine 1: ${STATE.variant('Variant 1')}`,
  )

  // The single-row bulk: the variant block rides (the main choice
  // checked by default), both projects checked.
  await selectRow(page, 'Run the linter 9')
  const dialog = await openBulkDialog(page)
  await expect(dialog.locator('.bulk-variants')).toBeVisible()
  await expect(dialog.locator('.bulk-variants')).toContainText('Main (main variant)')
  await checkProject(dialog, 'parser-core 0')
  await checkProject(dialog, 'sync-engine 1')
  await dialog.getByRole('button', { name: 'Apply' }).click()

  // One affected pair (parser-core's `none` cell) → direct send. The
  // alt's two halves: parser-core receives the MAIN variant, while
  // sync-engine's existing Variant 1 assignment is NOT replaced — and
  // the warning names that project.
  await expect(cellCheckbox(cellFor(page, 'Run the linter 9', PARSER_CORE))).toHaveAccessibleName(
    `Run the linter 9 — parser-core 0: ${STATE.main}`,
  )
  await expect(cellCheckbox(syncCell)).toHaveAccessibleName(
    `Run the linter 9 — sync-engine 1: ${STATE.variant('Variant 1')}`,
  )
  await expect(cellSelect(syncCell)).toHaveValue('Variant 1')
  await expect(bulkNotice(page)).toBeVisible()
  await expect(bulkNotice(page)).toContainText('Already assigned (left unchanged): sync-engine 1')
})
