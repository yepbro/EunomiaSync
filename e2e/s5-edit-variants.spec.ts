import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  cellCheckbox,
  cellSelect,
  cellFor,
  closeEditorClean,
  openRowEditor,
  openSettledShell,
  PARSER_CORE,
  STATE,
  SYNC_ENGINE,
} from './s3-s6-helpers'

// T-225, spec scenario S5 (§8, ~line 611): "Global edit and edit for a
// project. Main: 'Edit' from the library changes the variant for
// everyone; 'Edit for this project' from the matrix opens the
// per-project custom editor and stores the text in the cell's
// assignment (section 7.3). Success: the shared variant is not changed
// when edited from a project context, and the built file uses the
// custom text."
//
// The world is set S on port 1420; every test's fresh context re-seeds
// the mock store cold. The row under test is "Follow the style guide
// 2", unassigned at rest — the tests assign it first, so both halves
// of the scenario read a two-column world.
//
// The observability of "for everyone" and "the built file": the app's
// own file-preview window (MAIN-033) builds the target file from the
// served store — the mock's `project_build_preview` runs the ALG-020…023
// pipeline over the served assignments — so what the preview shows IS
// the built file's text, per project. That window is how both success
// halves are pinned from the user's seat:
// - a library edit lands in BOTH projects' previews (changed for
//   everyone);
// - a per-project custom edit lands ONLY in its own project's preview,
//   while the shared variant — re-read through the library editor —
//   keeps its stored text, and the other project's preview keeps the
//   shared text.
//
// The custom arm's served shape (MAIN-007): the disabled "Custom"
// select, the edit/delete icons beside the "+" affordance, the assign
// checkbox checked and visually enabled while its toggle announces the
// disarmed arm (the T-357 shape) — all asserted from the cell.
//
// This spec doubles as the WebKit hit-test pin (T-587, D-528): the
// playwright.config.ts webkit project runs it wherever the WebKit
// browser is installed (local-only until CI installs webkit — a run
// on a machine WITHOUT the binary FAILS at launch, it does not skip:
// `pnpm exec playwright install webkit` provides it). The second
// test's "+"-button click was the interception's exact surface — the
// cell's overflowing content vs the later sibling's box — and the
// third test pins the neighbor's checkbox against the spill.

const INSTRUCTION = 'Follow the style guide 2'
const ORIGINAL_TEXT = 'Follow the style guide.'
const LIBRARY_APPENDIX = 'Also check the naming.'
const CUSTOM_TEXT = 'Parser-core only: run the parser suite before every hand-off.'

/** Assigns the instruction to a project through the cell checkbox and
 *  waits for the main-assignment fold. */
async function assignMain(
  page: Page,
  instruction: string,
  project: string,
  columnIndex: number,
): Promise<void> {
  const cell = cellFor(page, instruction, columnIndex)
  await cellCheckbox(cell).click()
  await expect(cellCheckbox(cell)).toHaveAccessibleName(
    `${instruction} — ${project}: ${STATE.main}`,
  )
}

/** Opens a column's file-preview window and hands the dialog (the
 *  built text is its rendered content). */
async function openPreview(page: Page, project: string): Promise<Locator> {
  await page.getByRole('button', { name: `Preview file — ${project}` }).click()
  const dialog = page
    .locator('dialog[open]')
    .filter({ has: page.getByRole('heading', { name: 'File preview' }) })
  await expect(dialog).toBeVisible()
  return dialog
}

/** The main text the library editor shows for the row's Main variant —
 *  the textarea's value (the fetched stored body, D-187: the tree
 *  carries no content, the editor fetches). The fetch is async, so the
 *  read goes through the auto-retrying assertion, never a bare
 *  inputValue. */
async function expectEditorMainText(editor: Locator, stored: string): Promise<void> {
  await expect(editor.getByLabel('Variant text (Markdown)')).toHaveValue(stored)
}

test('S5 main: an edit from the library changes the variant for everyone', async ({ page }) => {
  await openSettledShell(page)
  await assignMain(page, INSTRUCTION, 'parser-core 0', PARSER_CORE)
  await assignMain(page, INSTRUCTION, 'sync-engine 1', SYNC_ENGINE)

  // "Edit" from the library: the row's pencil opens the instruction
  // editor; the Main variant's text edits and saves.
  const editor = await openRowEditor(page, INSTRUCTION)
  await expect(editor.locator('.ie-variant-item').first()).toContainText('Main')
  const textField = editor.getByLabel('Variant text (Markdown)')
  await textField.fill(`${ORIGINAL_TEXT}\n\n${LIBRARY_APPENDIX}`)
  await editor.getByRole('button', { name: 'Save' }).click()
  await expect(editor).toBeHidden()

  // Changed for EVERYONE: both served columns' built files carry the
  // edit — the preview is the built file's own text.
  const parserPreview = await openPreview(page, 'parser-core 0')
  await expect(parserPreview).toContainText(LIBRARY_APPENDIX)
  await parserPreview.getByRole('button', { name: 'Close' }).click()
  await expect(parserPreview).toBeHidden()

  const syncPreview = await openPreview(page, 'sync-engine 1')
  await expect(syncPreview).toContainText(LIBRARY_APPENDIX)
  await syncPreview.getByRole('button', { name: 'Close' }).click()
  await expect(syncPreview).toBeHidden()
})

test('S5 main: the per-project custom editor stores its own text and leaves the shared variant alone', async ({
  page,
}) => {
  await openSettledShell(page)
  await assignMain(page, INSTRUCTION, 'parser-core 0', PARSER_CORE)
  await assignMain(page, INSTRUCTION, 'sync-engine 1', SYNC_ENGINE)

  // "Edit for this project" from the matrix: the cell's "+" affordance
  // opens the per-project custom editor (MAIN-007).
  const cell = cellFor(page, INSTRUCTION, PARSER_CORE)
  await cell.locator('button.cell-icon--add').click()

  const custom = page.locator('dialog[open]').filter({
    has: page.getByRole('heading', {
      name: `Custom instruction — ${INSTRUCTION} — parser-core 0`,
    }),
  })
  await expect(custom).toBeVisible()
  // The per-project editor is the text-field-only shape: no variant
  // list, and the mode radios stand with replace checked (MAIN-034's
  // default).
  await expect(custom.locator('.ie-variant-list')).toHaveCount(0)
  const replaceRadio = custom.getByLabel('Fully replaces the library variant')
  await expect(replaceRadio).toBeChecked()

  // The fresh cell prefill is the base variant's copy (fetched through
  // variant_get); the user replaces it with the project's own text.
  const textField = custom.getByLabel('Variant text (Markdown)')
  await expect(textField).toHaveValue(`${ORIGINAL_TEXT}\n\nRun the checks before handing over.`)
  await textField.fill(CUSTOM_TEXT)
  await custom.getByRole('button', { name: 'Save' }).click()
  await expect(custom).toBeHidden()

  // The cell's custom shape (MAIN-007): the select disabled on
  // "Custom", the edit/delete icons beside the checkbox, the checkbox
  // checked and visually enabled while its toggle announces the
  // disarmed arm (the T-357 dead-lookout shape: unchecking would
  // delete the stored text — the delete icon's confirmed flow is the
  // removal path, the fixed tooltip says so) — and the state announces
  // the custom arm.
  const select = cellSelect(cell)
  await expect(select).toBeDisabled()
  await expect(select).toHaveValue('custom')
  await expect(cellCheckbox(cell)).toHaveAccessibleName(
    `${INSTRUCTION} — parser-core 0: ${STATE.custom}`,
  )
  await expect(cell.locator('button.cell-icon--edit')).toBeVisible()
  await expect(cell.locator('button.cell-icon--delete')).toBeVisible()
  await expect(cellCheckbox(cell)).toBeChecked()
  // "The checkbox stays active" (MAIN-007): no native disable — the
  // structural fact — while the toggle announces the disarmed arm
  // (aria-disabled, the T-357 dead-lookout shape: unchecking would
  // delete the stored text; the delete icon's confirmed flow is the
  // removal path, the fixed tooltip says so). The native fact reads
  // through an instanceof narrowing (the cell's checkbox is an
  // `input.assign`; anything else fails the pin loudly).
  const nativelyDisabled = await cellCheckbox(cell).evaluate((el) => {
    if (!(el instanceof HTMLInputElement)) return null
    return el.disabled
  })
  expect(nativelyDisabled).toBe(false)
  await expect(cellCheckbox(cell)).toHaveAttribute('aria-disabled', 'true')

  // The shared variant is NOT changed: the library editor re-reads the
  // stored Main text — still the seeded body, no custom leakage.
  const editor = await openRowEditor(page, INSTRUCTION)
  await expectEditorMainText(editor, `${ORIGINAL_TEXT}\n\nRun the checks before handing over.`)
  await closeEditorClean(editor)

  // The built file uses the custom text — in its own project only.
  const parserPreview = await openPreview(page, 'parser-core 0')
  await expect(parserPreview).toContainText(CUSTOM_TEXT)
  await parserPreview.getByRole('button', { name: 'Close' }).click()
  await expect(parserPreview).toBeHidden()

  const syncPreview = await openPreview(page, 'sync-engine 1')
  await expect(syncPreview).toContainText(ORIGINAL_TEXT)
  await expect(syncPreview).not.toContainText('Parser-core only')
  await syncPreview.getByRole('button', { name: 'Close' }).click()
  await expect(syncPreview).toBeHidden()
})

test('S5 main: the neighbor checkbox stays clickable while a cell is custom or extend', async ({
  page,
}) => {
  // The T-587 regression pin (D-528, review round 1): a cell's content
  // legitimately overflows its fixed box — in the custom/extend arms the
  // icon cluster is widest, and the spill zone reaches the NEIGHBORING
  // cell's own checkbox. The spill-ownership rule (matrix-cells.css's
  // z-2/z-1 lift) keeps every cell's content above the PREVIOUS cell's
  // spill while the neighbor's own content (same z, later in DOM) stays
  // on top in its own zone: the neighbor's checkbox toggles through
  // both arms, and no editor opens. (The ladder shape the first commit
  // landed handed the whole spill priority — this pin is red under it,
  // verified in the round-1 mutation record.)
  await openSettledShell(page)
  await assignMain(page, INSTRUCTION, 'parser-core 0', PARSER_CORE)
  await assignMain(page, INSTRUCTION, 'sync-engine 1', SYNC_ENGINE)

  const cell = cellFor(page, INSTRUCTION, PARSER_CORE)
  const neighborBox = cellCheckbox(cellFor(page, INSTRUCTION, SYNC_ENGINE))

  // The custom arm: test 2's own proven editor cadence (the asserts
  // are the flow's settle; a faster cadence trips the editor's
  // opening race — see the D-528 round-1 record).
  await cell.locator('button.cell-icon--add').click()
  const custom = page.locator('dialog[open]').filter({
    has: page.getByRole('heading', {
      name: `Custom instruction — ${INSTRUCTION} — parser-core 0`,
    }),
  })
  await expect(custom).toBeVisible()
  await expect(custom.locator('.ie-variant-list')).toHaveCount(0)
  const replaceRadio = custom.getByLabel('Fully replaces the library variant')
  await expect(replaceRadio).toBeChecked()
  const textField = custom.getByLabel('Variant text (Markdown)')
  await expect(textField).toHaveValue(`${ORIGINAL_TEXT}\n\nRun the checks before handing over.`)
  await textField.fill(CUSTOM_TEXT)
  await custom.getByRole('button', { name: 'Save' }).click()
  await expect(custom).toBeHidden()
  await expect(cellCheckbox(cell)).toHaveAccessibleName(
    `${INSTRUCTION} — parser-core 0: ${STATE.custom}`,
  )

  // The neighbor's own control: toggles, nothing else opens.
  await neighborBox.click()
  await expect(neighborBox).toHaveAccessibleName(`${INSTRUCTION} — sync-engine 1: ${STATE.none}`)
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await neighborBox.click()
  await expect(neighborBox).toHaveAccessibleName(`${INSTRUCTION} — sync-engine 1: ${STATE.main}`)

  // The extend arm: the same spill class, the extend-mark chip added.
  // The stored text cannot be displayed (D-187), so the reopen opens an
  // empty field; the mode-only switch with an empty field is the save
  // handler's loud refusal by design (the "type the text, then save"
  // hint) — the supplement text is typed, then saved.
  await cell.locator('button.cell-icon--edit').click()
  await expect(custom).toBeVisible()
  await custom.getByLabel('Supplements the library variant').check()
  await custom.getByLabel('Variant text (Markdown)').fill('Appended probe supplement.')
  await custom.getByRole('button', { name: 'Save' }).click()
  await expect(custom).toBeHidden()
  await expect(cell.locator('.extend-mark')).toBeVisible()
  await expect(cellCheckbox(cell)).toHaveAccessibleName(
    `${INSTRUCTION} — parser-core 0: ${STATE.extend}`,
  )
  await neighborBox.click()
  await expect(neighborBox).toHaveAccessibleName(`${INSTRUCTION} — sync-engine 1: ${STATE.none}`)
  await expect(page.locator('dialog[open]')).toHaveCount(0)
})
