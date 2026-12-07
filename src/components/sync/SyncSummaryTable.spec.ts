// The sync summary table's spec (T-203, OUT-009, MAIN-024, UI-011;
// D-357): the child table's own battery over PROP-driven rows (a pure
// component — no store, no IPC). The oracles are independent: the
// "exactly one status" tallies come from the fixture the test builds
// (OUT-009's AC literal), the expected hint text derives from the §10
// action catalog through the landed app-error-actions mapping (pinned
// by its own spec — this battery pins the PAIRING), with one whole-text
// literal (E_PROJECT_UNAVAILABLE's action) so the pairing is not
// self-referential alone, and the status words are the catalog's §6.2
// vocabulary.
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import SyncSummaryTable from './SyncSummaryTable.vue'
import { ERROR_ACTION_GROUPS } from '../app-error-actions'
import { i18n } from '../../i18n'
import type { ErrorCode } from '../../ipc'
import type { SyncSummaryRow } from '../../stores/sync/types'

/** A coded (skipped/failed) fixture row. */
function coded(
  projectId: string,
  project: string,
  status: 'skipped' | 'failed',
  code: ErrorCode,
  reason: string | null = 'the refusal line',
  targetFile: string | null = `/repos/${projectId}/AGENTS.md`,
): SyncSummaryRow {
  return { projectId, project, status, code, reason, targetFile }
}

/** An uncoded (written/unchanged/not_started) fixture row. */
function uncoded(
  projectId: string,
  project: string,
  status: 'written' | 'unchanged' | 'not_started',
  reason: string | null = null,
  targetFile: string | null = `/repos/${projectId}/AGENTS.md`,
): SyncSummaryRow {
  return { projectId, project, status, reason, targetFile }
}

function mountTable(rows: readonly SyncSummaryRow[]): VueWrapper {
  return mount(SyncSummaryTable, {
    props: { rows },
    global: { plugins: [i18n] },
  })
}

/** The rendered rows' (project, file, status, reason) in render order,
 * read through the cells' parity pairs (D-492/T-571): the AT-read name
 * spans, not the doubled textContent. */
function renderedRows(wrapper: VueWrapper): {
  project: string
  file: string
  status: string
  reason: string
}[] {
  return wrapper.findAll('tbody tr').map((row) => ({
    project: row.get('.ss-proj .visually-hidden').text(),
    file: row.get('.ss-file .visually-hidden').text(),
    status: row.find('.ss-st').text(),
    reason: row.get('.ss-reason .visually-hidden').text(),
  }))
}

/** The hint text the §10 catalog serves for a code (the pairing oracle). */
function hintFor(code: ErrorCode): string {
  return i18n.global.t(`errors.actions.${ERROR_ACTION_GROUPS[code]}`)
}

describe('SyncSummaryTable rows (OUT-009: each project exactly one status)', () => {
  it('renders one row per project, each with exactly one status word, tallies matching the rows', () => {
    // The fixture covers all five §6.2 statuses; the tallies are the
    // test's own arithmetic, never the component's.
    const rows = [
      uncoded('id-w', 'frontend', 'written'),
      uncoded('id-u', 'backend', 'unchanged'),
      coded('id-s', 'gone', 'skipped', 'E_PROJECT_UNAVAILABLE'),
      coded('id-f', 'locked', 'failed', 'E_FILE_LOCKED'),
      uncoded('id-n', 'stopped', 'not_started'),
    ]
    const wrapper = mountTable(rows)
    const rendered = renderedRows(wrapper)
    expect(rendered).toHaveLength(rows.length)
    // Every project renders exactly once, with exactly one status —
    // the render keys on the id (the duplicate-name twin below).
    expect(rendered.map((row) => row.project)).toEqual([
      'frontend',
      'backend',
      'gone',
      'locked',
      'stopped',
    ])
    const tallies: Record<string, number> = {}
    for (const row of rendered) tallies[row.status] = (tallies[row.status] ?? 0) + 1
    expect(tallies).toEqual({ written: 1, unchanged: 1, skipped: 1, failed: 1, 'not started': 1 })
  })

  it('keeps same-named projects distinct rows with their own data (the content twin)', () => {
    // §6.9: names are legally non-unique — two same-named projects are
    // two rows with their own files and statuses. THE KEY CHOICE (the
    // render keys on the id) is a review-enforced structural rule, not
    // behaviorally pinnable: probed against the installed Vue 3.5.45
    // renderer, a key-by-name mutant patches duplicate-keyed rows by
    // index through reorders (correct content either way) and emits NO
    // duplicate-key warning — the T-200 round-1 P2 finding, re-probed
    // here; a warning assertion or reorder pin would be vacuous
    // (rule 4). The content twin is the behavioral oracle: it reddens
    // a mutant that collapses or reuses rows for same-named projects.
    const rows = [
      uncoded('id-a', 'twin', 'written', null, '/repos/a/AGENTS.md'),
      coded('id-b', 'twin', 'failed', 'E_WRITE_FAILED', 'refused', '/repos/b/AGENTS.md'),
    ]
    const wrapper = mountTable(rows)
    const rendered = renderedRows(wrapper)
    expect(rendered).toHaveLength(2)
    expect(rendered[0].project).toBe(rendered[1].project)
    expect(rendered[0].file).not.toBe(rendered[1].file)
    expect(rendered[0].status).not.toBe(rendered[1].status)
  })
})

/**
 * The block's AT-read string — its visually-hidden name span's
 * content. The span must stay visible to AT: a doubly-hidden span
 * (aria-hidden ON the name span) would silence the block while every
 * text read still passes — guarded here (the D-492 r1 P2-2 lesson;
 * review r1 P3-1).
 */
function atName(block: DOMWrapper<Element> | Omit<DOMWrapper<Element>, 'exists'>): string {
  const span = block.get('.visually-hidden')
  expect(span.attributes('aria-hidden')).toBeUndefined()
  return span.text()
}

describe('SyncSummaryTable parity pairs (D-492, T-571)', () => {
  it('the headers, the caption and every cell name themselves through the pairs', () => {
    // The walk's convicted th/td class (D-485 fact 3): bare table
    // text exposes empty on the WebKitGTK bridge. Each header and
    // cell names itself through the visually-hidden span (the AT-read
    // string = the block's full visible content); the visible twin is
    // aria-hidden so a healthy engine reads it once. A mutant
    // stripping a span (or un-hiding a twin, or doubly-hiding a name
    // span) goes red here. The composed reason cell single-sources
    // its string through the reasonText helper — asserted against
    // independent literals.
    const rows = [
      uncoded('id-w', 'frontend', 'written', null, '/repos/w/AGENTS.md'),
      coded('id-s', 'gone', 'skipped', 'E_PROJECT_UNAVAILABLE', 'the refusal line', null),
    ]
    const wrapper = mountTable(rows)
    const headers = wrapper.findAll('thead th')
    expect(headers.map((th) => atName(th))).toEqual(['Project', 'Target file', 'Status', 'Reason'])
    // The twins must stay VISIBLY rendered too — hiding one (the hidden
    // attribute, an inline display:none, a hidden ancestor) leaves the
    // pair's visible half blank while the text read still passes (D-511
    // review r1 P3-2). Every parity-pair twin assertion in this file
    // carries the isVisible check beside it. The hide-by-class arm
    // rides beside it too (T-586): each twin's class list carries
    // neither visually-hidden nor hidden — visually-hidden hides
    // through CSS the unit environment never loads (the D-522
    // boundary), and hidden is pinned as the sibling DOM hide name.
    expect(headers.every((th) => th.get('span[aria-hidden="true"]').isVisible())).toBe(true)
    expect(headers.flatMap((th) => th.get('span[aria-hidden="true"]').classes())).not.toContain(
      'visually-hidden',
    )
    expect(headers.flatMap((th) => th.get('span[aria-hidden="true"]').classes())).not.toContain(
      'hidden',
    )
    expect(headers.map((th) => th.get('span[aria-hidden="true"]').text())).toEqual([
      'Project',
      'Target file',
      'Status',
      'Reason',
    ])
    // The caption stays the table's own name (reading iii: the caption
    // names the table's columns; the cells now carry their content).
    expect(wrapper.get('caption.visually-hidden').text()).toBe(
      'Sync results: project, target file, status and reason',
    )
    const written = wrapper.get('tbody tr')
    expect(atName(written.get('.ss-proj'))).toBe('frontend')
    expect(written.get('.ss-proj span[aria-hidden="true"]').isVisible()).toBe(true)
    expect(written.get('.ss-proj span[aria-hidden="true"]').classes()).not.toContain(
      'visually-hidden',
    )
    expect(written.get('.ss-proj span[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(written.get('.ss-proj span[aria-hidden="true"]').text()).toBe('frontend')
    expect(atName(written.get('.ss-file'))).toBe('/repos/w/AGENTS.md')
    expect(written.get('.ss-file span[aria-hidden="true"] code').isVisible()).toBe(true)
    expect(written.get('.ss-file span[aria-hidden="true"] code').classes()).not.toContain(
      'visually-hidden',
    )
    expect(written.get('.ss-file span[aria-hidden="true"] code').classes()).not.toContain('hidden')
    expect(written.get('.ss-file span[aria-hidden="true"] code').text()).toBe('/repos/w/AGENTS.md')
    expect(atName(written.get('.ss-st-cell'))).toBe('written')
    expect(written.get('.ss-st[aria-hidden="true"]').isVisible()).toBe(true)
    expect(written.get('.ss-st[aria-hidden="true"]').classes()).not.toContain('visually-hidden')
    expect(written.get('.ss-st[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(written.get('.ss-st[aria-hidden="true"]').text()).toBe('written')
    expect(atName(written.get('.ss-reason'))).toBe('—')
    expect(written.get('.ss-reason .ss-none[aria-hidden="true"]').isVisible()).toBe(true)
    expect(written.get('.ss-reason .ss-none[aria-hidden="true"]').classes()).not.toContain(
      'visually-hidden',
    )
    expect(written.get('.ss-reason .ss-none[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(written.get('.ss-reason .ss-none[aria-hidden="true"]').text()).toBe('—')
    const skipped = wrapper.findAll('tbody tr')[1]!
    expect(atName(skipped.get('.ss-proj'))).toBe('gone')
    // The absent file's honest em-dash on both arms of the pair.
    expect(atName(skipped.get('.ss-file'))).toBe('—')
    expect(skipped.get('.ss-file .ss-none[aria-hidden="true"]').isVisible()).toBe(true)
    expect(skipped.get('.ss-file .ss-none[aria-hidden="true"]').classes()).not.toContain(
      'visually-hidden',
    )
    expect(skipped.get('.ss-file .ss-none[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(skipped.get('.ss-file .ss-none[aria-hidden="true"]').text()).toBe('—')
    expect(atName(skipped.get('.ss-st-cell'))).toBe('skipped')
    expect(skipped.get('.ss-st[aria-hidden="true"]').isVisible()).toBe(true)
    expect(skipped.get('.ss-st[aria-hidden="true"]').classes()).not.toContain('visually-hidden')
    expect(skipped.get('.ss-st[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(skipped.get('.ss-st[aria-hidden="true"]').text()).toBe('skipped')
    // The composed reason cell: refusal line + E_* code + §10 hint,
    // joined with single spaces on the name span; the visible spans
    // carry the same parts aria-hidden.
    expect(atName(skipped.get('.ss-reason'))).toBe(
      'the refusal line E_PROJECT_UNAVAILABLE Locate the moved folder, or archive the project.',
    )
    expect(skipped.get('.ss-reason-text[aria-hidden="true"]').isVisible()).toBe(true)
    expect(skipped.get('.ss-reason-text[aria-hidden="true"]').classes()).not.toContain(
      'visually-hidden',
    )
    expect(skipped.get('.ss-reason-text[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(skipped.get('.ss-reason-text[aria-hidden="true"]').text()).toBe('the refusal line')
    expect(skipped.get('.ss-code-row[aria-hidden="true"] .ss-code').isVisible()).toBe(true)
    expect(skipped.get('.ss-code-row[aria-hidden="true"] .ss-code').classes()).not.toContain(
      'visually-hidden',
    )
    expect(skipped.get('.ss-code-row[aria-hidden="true"] .ss-code').classes()).not.toContain(
      'hidden',
    )
    expect(skipped.get('.ss-code-row[aria-hidden="true"] .ss-code').text()).toBe(
      'E_PROJECT_UNAVAILABLE',
    )
    expect(skipped.get('.ss-code-row[aria-hidden="true"] .ss-hint').isVisible()).toBe(true)
    expect(skipped.get('.ss-code-row[aria-hidden="true"] .ss-hint').classes()).not.toContain(
      'visually-hidden',
    )
    expect(skipped.get('.ss-code-row[aria-hidden="true"] .ss-hint').classes()).not.toContain(
      'hidden',
    )
    expect(skipped.get('.ss-code-row[aria-hidden="true"] .ss-hint').text()).toBe(
      'Locate the moved folder, or archive the project.',
    )
  })
})

describe('SyncSummaryTable coded rows (UI-011: the code and the what-to-do)', () => {
  it('a skipped/failed row carries its E_* code and the §10 action hint', () => {
    const rows = [
      coded('id-s', 'gone', 'skipped', 'E_PROJECT_UNAVAILABLE'),
      coded('id-f', 'locked', 'failed', 'E_FILE_LOCKED'),
    ]
    const wrapper = mountTable(rows)
    const first = wrapper.findAll('tbody tr')[0]!
    const second = wrapper.findAll('tbody tr')[1]!
    expect(first.find('.ss-code').text()).toBe('E_PROJECT_UNAVAILABLE')
    expect(first.find('.ss-hint').text()).toBe(hintFor('E_PROJECT_UNAVAILABLE'))
    expect(second.find('.ss-code').text()).toBe('E_FILE_LOCKED')
    expect(second.find('.ss-hint').text()).toBe(hintFor('E_FILE_LOCKED'))
  })

  it("the unavailable project's hint is the §10 Locate… sentence (the whole-text literal)", () => {
    // The independent whole-text oracle: §10's user action for
    // E_PROJECT_UNAVAILABLE (spec.md's §10 row), as the catalog words it.
    const wrapper = mountTable([coded('id-s', 'gone', 'skipped', 'E_PROJECT_UNAVAILABLE')])
    expect(wrapper.find('.ss-hint').text()).toBe('Locate the moved folder, or archive the project.')
  })

  it('an uncoded row renders no code chip and no hint', () => {
    const wrapper = mountTable([uncoded('id-w', 'frontend', 'written')])
    const row = wrapper.find('tbody tr')!
    expect(row.find('.ss-code').exists()).toBe(false)
    expect(row.find('.ss-hint').exists()).toBe(false)
  })
})

describe('SyncSummaryTable absent facts (no fabricated copy)', () => {
  it('a null target path and a null reason render the em-dash, never text', () => {
    const wrapper = mountTable([uncoded('id-n', 'stopped', 'not_started', null, null)])
    const row = wrapper.find('tbody tr')!
    // The em-dash reads through the file cell's parity name span (the
    // cell's textContent carries the pair twice — D-492/T-571).
    expect(row.get('.ss-file .visually-hidden').text()).toBe('—')
    expect(row.get('.ss-file .ss-none[aria-hidden="true"]').isVisible()).toBe(true)
    expect(row.get('.ss-file .ss-none[aria-hidden="true"]').classes()).not.toContain(
      'visually-hidden',
    )
    expect(row.get('.ss-file .ss-none[aria-hidden="true"]').classes()).not.toContain('hidden')
    expect(row.get('.ss-file .ss-none[aria-hidden="true"]').text()).toBe('—')
    expect(row.find('.ss-reason .ss-none').exists()).toBe(true)
    expect(row.find('.ss-reason .ss-reason-text').exists()).toBe(false)
  })

  it('a present path and reason render verbatim (the wire spelling)', () => {
    const wrapper = mountTable([
      coded(
        'id-s',
        'gone',
        'skipped',
        'E_MARKERS_INVALID',
        'Scheme B markers are missing in the target file',
        '/repos/marked/CLAUDE.md',
      ),
    ])
    const row = wrapper.find('tbody tr')!
    expect(row.find('.ss-file code').text()).toBe('/repos/marked/CLAUDE.md')
    expect(row.find('.ss-reason-text').text()).toBe(
      'Scheme B markers are missing in the target file',
    )
  })
})
