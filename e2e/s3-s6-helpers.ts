import { expect, type Locator, type Page } from '@playwright/test'

// Shared helpers for the S3–S6 scenario specs (T-225, spec §8/§15.1):
// e2e/s3-create-instruction.spec.ts, e2e/s4-choose-variant.spec.ts,
// e2e/s5-edit-variants.spec.ts, e2e/s6-assign-to-projects.spec.ts.
// The scope and the readings live in the specs' headers and
// DECISIONS.md (the entry this task appends). The world is set S on
// port 1420 (playwright.config.ts pins VITE_IPC_FIXTURES=s), the same
// mock-backed Vite server every shell spec rides; each test's fresh
// browser context re-seeds the mock store cold (the smoke spec's
// isolation note).

/** The served ACTIVE columns of set S, in sort order — the grid adds
 *  the two pinned columns, so the first project cell is aria-colindex 3
 *  (the virtualized grid's ARIA contract, NFR-022). */
export const PARSER_CORE = 3
export const SYNC_ENGINE = 4

/** The cell state labels (matrix.json's `cell.state*` strings) the
 *  accessible names below pin. */
export const STATE = {
  none: 'Not assigned',
  main: 'Assigned, main variant',
  variant: (name: string): string => `Assigned, variant ${name}`,
  custom: 'Assigned, custom text',
  extend: 'Assigned, custom text extending a variant',
  empty: 'Assigned, empty variant',
} as const

/**
 * The settled-load gate (the smoke/a11y specs' order): the counter
 * renders only once the stores' loads have settled, so every fact the
 * specs read below is the served world's steady state, not the
 * pre-load skeleton — and the DEV screen gallery (T-363, dev chrome)
 * is removed before any interaction, exactly like the shell specs do.
 */
export async function openSettledShell(page: Page): Promise<void> {
  await page.goto('/')
  await expect(page.locator('.sync-counter')).toContainText('no projects with unsynced changes')
  const devGallery = page.locator('.dev-gallery')
  await devGallery.waitFor({ state: 'attached' })
  await devGallery.evaluate((element) => element.remove())
}

/**
 * The grid row of one instruction: the body row whose row-header name
 * matches the instruction's title (a string is Playwright's
 * case-insensitive substring match — anchor with a RegExp when the
 * pin is case-sensitive); the lookup is by the user's own fact —
 * never by an aria-rowindex that shifts with the tree.
 */
export function rowByName(page: Page, instruction: string | RegExp): Locator {
  return page.locator('.grid-body [role="row"]').filter({
    has: page.locator('.c-name .name', { hasText: instruction }),
  })
}

/** The assignment cell of one instruction under one served column
 *  (the column indexes above). */
export function cellFor(page: Page, instruction: string, columnIndex: number): Locator {
  return rowByName(page, instruction).locator(`.c-cell[aria-colindex="${columnIndex}"]`)
}

/** The assign checkbox of one cell — the checkbox's accessible name is
 *  §11.2's "instruction — project: state" (NFR-019), the state pins
 *  below read through it. */
export function cellCheckbox(cell: Locator): Locator {
  return cell.locator('input.assign')
}

/** The variant select of one cell. */
export function cellSelect(cell: Locator): Locator {
  return cell.locator('select.variant-select')
}

/**
 * Opens the instruction editor the way the user opens it from the
 * matrix — the row's pencil ("Edit instruction: {name}", MAIN-006) —
 * and waits for the editor dialog's own title (the payload's name is
 * in it: "Edit instruction — {name}").
 */
export async function openRowEditor(page: Page, instruction: string): Promise<Locator> {
  await rowByName(page, instruction)
    .getByRole('button', { name: `Edit instruction: ${instruction}` })
    .click()
  const dialog = page
    .locator('dialog[open]')
    .filter({ has: page.getByRole('heading', { name: `Edit instruction — ${instruction}` }) })
  await expect(dialog).toBeVisible()
  return dialog
}

/**
 * Adds one variant in the OPEN editor (LIB-017): "Copy of main" or
 * "Empty", then waits for the new row in the variant list — the first
 * free name "Variant N" is the command's own answer (the list shows
 * the created row). The add is a committed store action; the editor's
 * drafts stay clean afterwards.
 */
export async function addVariant(
  editor: Locator,
  source: 'copy' | 'empty',
  createdName: string,
): Promise<void> {
  const addLabel = source === 'copy' ? 'Copy of main' : 'Empty'
  await editor.getByRole('button', { name: addLabel, exact: true }).click()
  await expect(editor.locator('.ie-variant-item', { hasText: createdName })).toBeVisible()
}

/** Closes an editor with clean drafts — Cancel (no guard stands over
 *  a clean close) — and waits for the dialog to leave the DOM. */
export async function closeEditorClean(editor: Locator): Promise<void> {
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(editor).toBeHidden()
}
