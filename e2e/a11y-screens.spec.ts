import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { collectPageErrors, expectNoFindings, WCAG_21_AA_TAGS } from './a11y'

// T-222 (NFR-019/020/022, UI-021, §12.4): the axe sweeps over the
// DIALOG and SHOWCASE screens — the surfaces the DEV gallery exposes
// through `#screen=<id>` (src/dev/screens.ts): the matrix cell and
// header states (the eight §11.2 states, the five column statuses),
// the empty states, the floating layers, the instruction editor in its
// three states, the library dialogs, the sync dialogs and the shared
// confirm renderer. The main window's own surfaces ride the sibling
// a11y-main.spec.ts; the scope (WCAG 2.1 AA tags, the separate
// target-size sweep for NFR-019's 24px clause, both themes) and the
// manual screen-reader half are documented there.
//
// The gallery is DEV chrome: its launcher button is removed before the
// scans (the mounted screen lives INSIDE the gallery element, so —
// unlike the shell specs — only the launcher goes, not the wrapper).
//
// The GATE is the screen's CONTENT, not its frame (round-1 P2-3): a
// thrown onMounted is not a Playwright failure, and a sweep over an
// empty wrapper would pass vacuously — so every screen names the
// content its scan must see (the store-driven dialogs their data
// rows, the boards their cells), and uncaught page errors fail the
// test (the collectPageErrors contract in e2e/a11y.ts).

type ScreenKind = 'showcase' | 'dialog'

/** The scanned screens: id, what mounts, and the spec surface it
 *  covers. `content` names the selector whose visibility proves the
 *  screen is really up — for the store-driven dialogs the first data
 *  element (the fixture worlds are populated; the rows are the
 *  scan's subject), for plain dialogs the open dialog itself. */
const SCREENS: ReadonlyArray<{
  id: string
  kind: ScreenKind
  content: string
}> = [
  // The matrix family: the cell/header state boards (§11.2), the empty
  // states (UI-012), the floating layers (the variant picker is
  // MAIN-006's Enter surface), and the bulk dialogs.
  { id: 'matrix-cells', kind: 'showcase', content: '.cell-states-row .c-cell' },
  { id: 'matrix-headers', kind: 'showcase', content: '.header-states-row .c-proj' },
  { id: 'matrix-empty', kind: 'showcase', content: '[role="grid"]' },
  { id: 'matrix-menu', kind: 'showcase', content: '.column-menu' },
  { id: 'matrix-popover', kind: 'showcase', content: '.showcase' },
  { id: 'matrix-tooltip', kind: 'showcase', content: '.showcase' },
  { id: 'matrix-bulk', kind: 'showcase', content: 'dialog[open]' },
  { id: 'matrix-bulk-confirm', kind: 'showcase', content: 'dialog[open]' },
  // The library family: the editor's three states, the history panel,
  // the restore/delete confirmations — and the landed editor-close
  // confirmation (UnsavedChangesDialog, a direct registration). The
  // per-project CUSTOM editor is the text-field-only shape (MAIN-007:
  // no variant list), hence its own content gate.
  { id: 'library-editor', kind: 'showcase', content: 'dialog[open] .ie-variant-list' },
  { id: 'library-editor-empty', kind: 'showcase', content: 'dialog[open] .ie-variant-list' },
  { id: 'library-editor-custom', kind: 'showcase', content: 'dialog[open] .field-label' },
  // The history panel populates from the mocked store inside onMounted:
  // the scan's subject is its operation rows, not the frame.
  { id: 'library-history', kind: 'showcase', content: 'dialog[open] .hist-op' },
  { id: 'library-restore', kind: 'showcase', content: 'dialog[open]' },
  { id: 'library-variant-delete', kind: 'showcase', content: 'dialog[open]' },
  { id: 'library-unsaved', kind: 'dialog', content: 'dialog[open]' },
  { id: 'library-hide', kind: 'dialog', content: 'dialog[open]' },
  { id: 'library-heading', kind: 'showcase', content: 'dialog[open]' },
  { id: 'library-heading-delete', kind: 'dialog', content: 'dialog[open]' },
  // The sync family (the landed sync panel's dialogs): both populate
  // from the mocked store — gate on the run badge / the table rows.
  { id: 'sync-summary', kind: 'showcase', content: 'dialog[open] .ss-run-badge' },
  { id: 'sync-pending', kind: 'showcase', content: 'dialog[open] table tbody tr' },
  // The shared confirmation renderer's two arms (UI-010/NFR-021).
  { id: 'ui-confirm', kind: 'showcase', content: 'dialog[open]' },
  { id: 'ui-confirm-name', kind: 'showcase', content: 'dialog[open]' },
]

/** Mounts the screen, drops the dev launcher, and gates on the screen's
 *  own content (see the header). Returns the page-error sink to assert
 *  empty at the end of the test. */
async function mountScreen(
  page: Page,
  screen: { id: string; kind: ScreenKind; content: string },
): Promise<string[]> {
  const pageErrors = collectPageErrors(page)
  await page.goto(`/#screen=${screen.id}`)
  const launcher = page.locator('.dev-gallery > button')
  await launcher.waitFor({ state: 'attached' })
  await launcher.evaluate((element) => element.remove())
  // The dialogs are NATIVE <dialog> elements (implicit dialog role —
  // they carry no ARIA role attribute to select on), hence the element
  // selector inside the content gates.
  await expect(
    page.locator(screen.content).first(),
    `"${screen.id}" (${screen.kind}) must mount its scan subject`,
  ).toBeVisible()
  return pageErrors
}

for (const screen of SCREENS) {
  test(`"${screen.id}" has no WCAG 2.1 AA violations in the light theme`, async ({ page }) => {
    const pageErrors = await mountScreen(page, screen)
    await expectNoFindings(
      new AxeBuilder({ page }).withTags([...WCAG_21_AA_TAGS]),
      `${screen.id} (light)`,
    )
    expect(pageErrors, 'no uncaught page errors').toEqual([])
  })

  test(`"${screen.id}" has no WCAG 2.1 AA violations in the dark theme (UI-021)`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    const pageErrors = await mountScreen(page, screen)
    await expectNoFindings(
      new AxeBuilder({ page }).withTags([...WCAG_21_AA_TAGS]),
      `${screen.id} (dark)`,
    )
    expect(pageErrors, 'no uncaught page errors').toEqual([])
  })

  test(`"${screen.id}" meets the 24px tap-target floor (NFR-019, axe target-size)`, async ({
    page,
  }) => {
    const pageErrors = await mountScreen(page, screen)
    await expectNoFindings(
      new AxeBuilder({ page }).withRules(['target-size']),
      `${screen.id} target-size (light)`,
    )
    expect(pageErrors, 'no uncaught page errors').toEqual([])
  })
}
