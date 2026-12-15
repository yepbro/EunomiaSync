import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { collectPageErrors, expectNoFindings, removeDevGallery, WCAG_21_AA_TAGS } from './a11y'

// T-222 (NFR-019/020/022, UI-021, §12.4): the AUTOMATED half of the
// accessibility acceptance — axe sweeps over the app's own surfaces in
// a real Chromium (the mock-backed Vite server, §15.1) asserting zero
// WCAG 2.1 AA violations (and no untriaged axe "incomplete" items —
// the allowlist lives in e2e/a11y.ts). This file owns the MAIN
// WINDOW's surfaces: the shell at rest, its matrix grid, and the
// create-instruction dialog opened the way the user opens it — with
// its OWN dark arm, since the create dialog is not one of the gallery
// editor states (whose dark arms ride a11y-screens.spec.ts). The
// manual screen-reader passes (the half automation cannot prove,
// NFR-019's scenario target) live in docs/manual-smoke.md (item 18) —
// no pseudo-tests here.
//
// The scope is exactly the spec's WCAG 2.1 AA target: the wcag2a /
// wcag2aa / wcag21a / wcag21aa rule tags. NFR-019 adds one clause
// outside that tag set — "the tap target size is at least 24 px"
// (WCAG 2.2's 2.5.8) — enforced by axe's target-size rule, which is
// disabled by default (verified in the shipped axe-core 4.14.1:
// `enabled: false`, minSize 24, the target-offset spacing alternative
// as the second arm), so it runs as its OWN sweep below, in light
// only (geometry does not vary by theme).
//
// UI-021 pins text contrast for BOTH themes, so the contrast-bearing
// sweeps run in light and again in dark (emulateMedia drives the real
// theme bridge the T-145 smoke spec pins). The target-size sweep is
// the exception by design: geometry does not vary by theme, so it
// runs in light only.
//
// The DEV-only screen gallery (T-363) is dev chrome, not app UI: it is
// removed before every scan exactly like the smoke specs remove it.

// The file's timeout ceiling (T-764): the full-page axe scan in the
// light theme measures ~25–30 s on a loaded host (the T-740 workup),
// right at Playwright's 30 s default. 120 s is ×4 the measured worst
// band (the required floor is ×3): a ceiling for the measured load
// band, not an oracle and not a licence to be slow (the
// ActivityDialog.spec.ts ceiling discipline, D-577 residual). The
// scans, their axe scope and every assertion stay untouched. The call
// is test.setTimeout, not test.slow: it pins the ceiling explicitly
// instead of tripling whatever the default happens to be.
const A11Y_TIMEOUT_MS = 120_000

/** The settled-load gate (the smoke spec's order): the counter renders
 *  only once the stores' loads have settled, so the scans below mean
 *  the served world's steady state, not the pre-load skeleton. */
async function settledShell(page: Page): Promise<void> {
  await page.goto('/')
  await expect(page.locator('.sync-counter')).toContainText('no projects with unsynced changes')
  await removeDevGallery(page)
}

test('the shell at rest has no WCAG 2.1 AA violations in the light theme', async ({ page }) => {
  test.setTimeout(A11Y_TIMEOUT_MS)
  const pageErrors = collectPageErrors(page)
  await settledShell(page)
  await expectNoFindings(
    new AxeBuilder({ page }).withTags([...WCAG_21_AA_TAGS]),
    'shell at rest (light)',
  )
  expect(pageErrors, 'no uncaught page errors').toEqual([])
})

test('the shell at rest has no WCAG 2.1 AA violations in the dark theme (UI-021)', async ({
  page,
}) => {
  test.setTimeout(A11Y_TIMEOUT_MS)
  const pageErrors = collectPageErrors(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await settledShell(page)
  await expectNoFindings(
    new AxeBuilder({ page }).withTags([...WCAG_21_AA_TAGS]),
    'shell at rest (dark)',
  )
  expect(pageErrors, 'no uncaught page errors').toEqual([])
})

test('the matrix grid has no WCAG 2.1 AA violations in either theme (NFR-019)', async ({
  page,
}) => {
  test.setTimeout(A11Y_TIMEOUT_MS)
  const pageErrors = collectPageErrors(page)
  await settledShell(page)
  await expectNoFindings(
    new AxeBuilder({ page }).withTags([...WCAG_21_AA_TAGS]).include('[role="grid"]'),
    'matrix grid (light)',
  )
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectNoFindings(
    new AxeBuilder({ page }).withTags([...WCAG_21_AA_TAGS]).include('[role="grid"]'),
    'matrix grid (dark)',
  )
  expect(pageErrors, 'no uncaught page errors').toEqual([])
})

test('the shell with the create-instruction dialog open has no WCAG 2.1 AA violations', async ({
  page,
}) => {
  test.setTimeout(A11Y_TIMEOUT_MS)
  const pageErrors = collectPageErrors(page)
  await settledShell(page)
  // The user's own entry: the toolbar's "+ New instruction" (LIB-002's
  // create dialog — the toolbar button's surface; the EDITOR's states
  // are the library-editor* gallery screens in a11y-screens.spec.ts).
  // This is a modal-open state — where the axe findings usually hide
  // (the vue-a11y skill's testing note).
  await page.getByRole('button', { name: 'New instruction' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expectNoFindings(
    new AxeBuilder({ page }).withTags([...WCAG_21_AA_TAGS]),
    'create dialog open (light)',
  )
  // The dark arm rides the SAME open dialog (round-2 P2-1): the
  // create dialog is not one of the gallery editor states, so this
  // modal surface carries its own UI-021 dark sweep — its fields,
  // select and error line render unique markup no other screen
  // covers.
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectNoFindings(
    new AxeBuilder({ page }).withTags([...WCAG_21_AA_TAGS]),
    'create dialog open (dark)',
  )
  expect(pageErrors, 'no uncaught page errors').toEqual([])
})

// NFR-019's own clause, outside the WCAG 2.1 AA tag set: every tap
// target at least 24 px (or WCAG 2.5.8's spacing alternative — the
// rule's second arm). The rule is disabled by default, hence the
// dedicated sweep (see this file's header).
test('the shell meets the 24px tap-target floor (NFR-019, axe target-size)', async ({ page }) => {
  test.setTimeout(A11Y_TIMEOUT_MS)
  const pageErrors = collectPageErrors(page)
  await settledShell(page)
  await expectNoFindings(
    new AxeBuilder({ page }).withRules(['target-size']),
    'shell target-size (light)',
  )
  expect(pageErrors, 'no uncaught page errors').toEqual([])
})
