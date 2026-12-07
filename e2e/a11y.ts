import AxeBuilder from '@axe-core/playwright'
import { expect, type Page } from '@playwright/test'

// Shared helpers for the a11y sweeps (e2e/a11y-main.spec.ts and
// e2e/a11y-screens.spec.ts, T-222). The scope and the readings live in
// the specs' headers and DECISIONS.md D-515.

export const WCAG_21_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] as const

/**
 * The triaged `incomplete` bucket (axe's "needs a human decision"
 * list), as a rule-id → { matches, exact, htmlMatches, reason }
 * allowlist. Every node axe reports under an incomplete rule must
 * match its entry's `matches` substring against the node's target
 * chain, or the whole chain equal to an `exact` entry, or an
 * `htmlMatches` pair — a chain fragment AND a required fragment of
 * the node's serialized HTML (content included: the containment test
 * runs on axe's whole node snippet, not the opening tag alone), for
 * decisions that key on the node's class (the chain alone can name
 * only the id/element shape).
 * A NEW incomplete (a new rule, a new node, or a node matching none
 * of the three arms) fails the run, exactly like a violation would.
 * Entries carry the reason a human decision went the documented way.
 */
export const INCOMPLETE_ALLOWLIST: Record<
  string,
  {
    matches?: string[]
    exact?: string[]
    htmlMatches?: Array<{ chain: string; html: string }>
    reason: string
  }
> = {
  // The §11.2 changed cell's suffix and the cell-state board's row
  // labels: axe cannot always resolve the effective background behind
  // small text inside layered cells (the tint sits on a parent the
  // walker does not always attribute). The pairs themselves are pinned
  // by theme.spec.ts's mirrors ("muted texts keep AA on the matrix
  // tinted states"), which read the shipped stylesheets and recompute
  // the WCAG ratio — the human decision is covered there, not here.
  // The bare "h2" / ".showcase-hint" chains are the dev showcase
  // pages' own title and hint (dev chrome, full-contrast ink on the
  // plain page background; the demo pages carry no app copy). A
  // DETERMINABLE contrast failure on any of these still reports as a
  // violation — an incomplete cannot mask one. Match sets are pinned
  // to the chains the green run actually produces (round-2 P2-2); axe
  // reports the minimal unique selector, hence the bare "h2" exact
  // entry, and a broader fragment would excuse defects this reason
  // never decided.
  //
  // The htmlMatches pair (T-584) is the useId-keyed .field-label
  // idiom — app-wide (the settings dialogs' Name/Label/Description/
  // Base-file fields, the scheme blocks, ConfirmDialog's name ask,
  // the editor/create/heading fields), not just the settings family:
  // every instance rides the SAME theme-pinned pair (--ink-muted on
  // the dialog's --surface), so one decided class covers them; the
  // id-prefix chain alone would have covered the visually-hidden
  // useId labels too, whose pairs this reason never decided — hence
  // the class pin on the node's serialized HTML. The verdict's
  // measured mechanism (round-1 P2-1, probed at the sweep's 1280×720)
  // is the case that PRODUCED the decision, not a property of every
  // matched node: on projects-settings-a the base-file field sits
  // BELOW the visible fold of the scrollable .ps-body (scrollTop 0,
  // scrollHeight 782 vs clientHeight 463), so axe's
  // background-attribution hit test at the label's rect returns an
  // ancestor instead of the label — its "partially obscured" wording
  // for the miss (the select below is
  // 5 px clear of the label's box; there is no overlap). The sibling
  // labels above the fold compute fine, and this label computes fine
  // once scrolled into view: the pair itself is chromatically
  // determined and pinned by theme.spec.ts (ink-muted on surface,
  // both themes; ≈5.1:1 light, 6.2:1 dark). The entry is tuned to the
  // default scroll position — another scroll position can surface
  // different untriaged chains (probed: the bottom scroll yields
  // label[for="v-0-5"], label[for="v-0-8"], .ps-hint nodes), which
  // are then triaged on their own, never excused by this entry.
  'color-contrast': {
    matches: ['.showcase-label', '.cell-changed-mark', '.showcase-hint'],
    exact: ['h2'],
    htmlMatches: [{ chain: 'label[for="v-0-', html: 'class="field-label"' }],
    reason:
      'background attribution (tinted cells / dev showcase chrome) and the useId-keyed .field-label idiom — every instance rides the theme.spec.ts-pinned ink-muted/surface pair; the below-fold clip on projects-settings-a is the case that produced the decision; only .field-label-classed nodes are excused',
  },
  // NFR-019's literal clause (>= 24px) is met by every flagged target —
  // the cell box is 150x28 and the 24px select/checkbox are the rule's
  // own PASSING targets since the T-222 fix; what axe cannot decide is
  // WCAG 2.5.8's SPACING alternative — the rule's second arm — for the
  // absolutely-positioned virtualized cells (the reported chains are
  // the production cell's shape: `.c-cell[aria-colindex=…][role=
  // "gridcell"]`) and the cell's "+" icon partially obscured by a
  // neighbor (the class predates the fix: the base code produced the
  // same incompletes plus the 18px select).
  'target-size': {
    matches: ['.c-cell[aria-colindex', '.cell-icon--add'],
    reason:
      'the >= 24px literal is met and pinned by the rule passing the real controls; the 2.5.8 spacing arm is undecidable here',
  },
  // The production empty state (UI-012) renders the rowgroup with no
  // rows — the rowless world IS the empty state. axe asks for a human
  // review of any rowgroup without rows; the review happened: the
  // onboarding panels replace the grid's body (MatrixGrid.vue's
  // emptyKind arms), and the keyboard/unit suites pin the state's
  // behavior. The match is the grid BODY's chain fragment (all three
  // reported chains carry it) — a rowless rowgroup anywhere else
  // fails.
  'aria-required-children': {
    matches: ['.grid-body[role="rowgroup"]'],
    reason: 'the UI-012 empty state renders the rowless world by design',
  },
  // WCAG 2.5.3 label-in-name: the Help button's visible label is a
  // single character ("?"), which axe reports as permanently
  // undecidable. The relation is pinned by a unit assertion instead
  // (AppToolbar.spec.ts: the accessible name contains the visible
  // text) — "Help (?)". The chain is matched exactly.
  'label-content-name-mismatch': {
    exact: ['button[title="Help (F1)"]'],
    reason: 'one-character visible label; the relation is unit-pinned',
  },
}

/**
 * The violations formatted for the failure message: rule id, impact,
 * how many nodes, and the first node targets — a red run must name
 * what to fix, not just that something failed.
 */
export function formatViolations(
  results: Awaited<ReturnType<AxeBuilder['analyze']>>,
  sweep: string,
): string {
  const parts: string[] = []
  if (results.violations.length > 0) {
    parts.push(
      `${sweep}: ${results.violations.length} WCAG 2.1 AA violation kind(s)`,
      ...results.violations.flatMap((violation) => [
        `  ${violation.id} (${violation.impact}) ×${violation.nodes.length} — ${violation.help}`,
        ...violation.nodes
          .slice(0, 5)
          .map((node) => `    ${node.target.join(' ') || '(no target)'}`),
      ]),
    )
  }
  // The incomplete bucket: every node must sit in the triaged
  // allowlist above (rule id AND one of the three arms — a `matches`
  // fragment inside the chain, the whole chain equal to an `exact`
  // entry, or an `htmlMatches` pair's chain AND node-html fragments
  // both present) — anything else is a finding axe wants a human on,
  // and nobody has decided it.
  const untriaged = results.incomplete.flatMap((incomplete) => {
    const entry = INCOMPLETE_ALLOWLIST[incomplete.id]
    if (entry === undefined) {
      return incomplete.nodes.map(
        (node) => `  ${incomplete.id} — UNTRIAGED RULE — ${node.target.join(' ')}`,
      )
    }
    return incomplete.nodes
      .filter((node) => {
        const chain = node.target.join(' ')
        const fragmentHit = entry.matches?.some((match) => chain.includes(match)) ?? false
        const exactHit = entry.exact?.some((whole) => chain === whole) ?? false
        // The htmlMatches arm: the chain fragment AND the required
        // node-html fragment both present — a decision that keys on
        // the node's class is enforced on the class, not on the id
        // shape alone.
        const htmlMatchHit =
          entry.htmlMatches?.some(
            (pair) => chain.includes(pair.chain) && node.html.includes(pair.html),
          ) ?? false
        return !fragmentHit && !exactHit && !htmlMatchHit
      })
      .map((node) => `  ${incomplete.id} — UNTRIAGED NODE — ${node.target.join(' ')}`)
  })
  if (untriaged.length > 0) {
    parts.push(`${sweep}: ${untriaged.length} untriaged incomplete node(s)`, ...untriaged)
  }
  return parts.join('\n')
}

/** The zero-findings assertion: violations AND untriaged incompletes. */
export async function expectNoFindings(builder: AxeBuilder, sweep: string): Promise<void> {
  const results = await builder.analyze()
  expect(formatViolations(results, sweep), `${sweep} reported a11y findings`).toEqual('')
}

/** The DEV gallery's launcher button — dev chrome, removed before scans. */
export async function removeDevGallery(page: Page): Promise<void> {
  const gallery = page.locator('.dev-gallery')
  await gallery.waitFor({ state: 'attached' })
  await gallery.evaluate((element) => element.remove())
}

/**
 * Collects uncaught page errors for the current test: a screen whose
 * setup throws (a showcase staging on fixture drift, a store mount
 * failing) must fail the sweep instead of green-scanning an empty
 * wrapper (round-1 P2-3). Returns the array to assert empty at the
 * end of the test.
 */
export function collectPageErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', (error) => {
    errors.push(`${error.name}: ${error.message}`)
  })
  return errors
}
