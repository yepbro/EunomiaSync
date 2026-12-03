// The sync domain's wire → view-model mapper spec (T-155; the boundary
// rule's "табличные тесты", the T-153/T-154 shape). The oracles are
// independent everywhere: the narrowing tables' members are the §6.2
// vocabulary literals the spec names, the stamp literal is a
// hand-pinned `formatDateTime` rendering verified against UI-020
// (local wall time + the zone, en/UTC — the D-272 posture), the dirty
// fold's convergence is the event payload's ABSOLUTE-verdict contract
// (the `state://dirty` wire docs), and the join's order pin is
// ALG-001's read-order rule — none of them mirror the code.
//
// The contract-bug arms (an unknown verdict/status literal, progress
// numbers that disagree) are pinned as THROWS: a wire lie must never
// render as silent garbage.

import { describe, expect, it } from 'vitest'
import type { DirtyEventWire, SyncProgressEventWire, SyncRunSummaryWire } from '../../ipc/contract'
import type { ProjectColumn } from '../projects/types'
import type { SyncRunProjectRow } from './types'
import {
  foldDirtyEvent,
  toDirtyRows,
  toErrorCode,
  toLastSuccess,
  toProgressView,
  toProjectOutcome,
  toRunStatus,
  toRunSummary,
  toSummaryDisplayRows,
  toVerdict,
} from './mappers'

/** A run summary with every field stated (the Serialize half's shape). */
function wireSummary(overrides: Partial<SyncRunSummaryWire>): SyncRunSummaryWire {
  return {
    run_id: '0197c0b1-0aaa-7000-8000-00000000r000'.replace('r', '7'),
    verdict: 'success',
    started_at: '2026-11-17T12:00:00.000Z',
    finished_at: '2026-11-17T12:00:09.000Z',
    projects_total: 2,
    projects_written: 1,
    projects_unchanged: 1,
    projects_skipped: 0,
    projects_failed: 0,
    details: null,
    projects: [
      {
        project_id: 'p-written',
        status: 'written',
        target_path: '/repos/frontend/AGENTS.md',
        error_code: null,
        error_message: null,
      },
      {
        project_id: 'p-unchanged',
        status: 'unchanged',
        target_path: '/repos/backend/AGENTS.md',
        error_code: null,
        error_message: null,
      },
    ],
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// toVerdict / toProjectOutcome — the §6.2 narrowing tables
// ---------------------------------------------------------------------------

describe('toVerdict (the closed §6.2 verdict vocabulary)', () => {
  it('maps every verdict the spec names, and only those', () => {
    expect(toVerdict('success')).toBe('success')
    expect(toVerdict('partial')).toBe('partial')
    expect(toVerdict('failed')).toBe('failed')
    expect(toVerdict('aborted')).toBe('aborted')
    // `interrupted` reaches summaries only through the cold-start read
    // (a crash-recovered attempt's row — the wire's own doc).
    expect(toVerdict('interrupted')).toBe('interrupted')
  })

  it('throws on a literal outside the vocabulary — a contract bug, class-only (rule 8, D-452)', () => {
    // The full-sentence pin: the offending literal never interpolates,
    // so 'won' appears nowhere in the message.
    expect(() => toVerdict('won')).toThrow(
      'unknown sync run verdict (one of: success, partial, failed, aborted, interrupted)',
    )
  })
})

describe('toProjectOutcome (the closed §6.2 per-project vocabulary)', () => {
  it('maps every status the spec names, `not_started` included', () => {
    expect(toProjectOutcome('written')).toBe('written')
    expect(toProjectOutcome('unchanged')).toBe('unchanged')
    expect(toProjectOutcome('skipped')).toBe('skipped')
    expect(toProjectOutcome('failed')).toBe('failed')
    expect(toProjectOutcome('not_started')).toBe('not_started')
  })

  it('throws on a literal outside the vocabulary — a contract bug, class-only (rule 8, D-452)', () => {
    expect(() => toProjectOutcome('skipped!')).toThrow(
      'unknown sync project status (one of: written, unchanged, skipped, failed, not_started)',
    )
  })
})

// ---------------------------------------------------------------------------
// toRunSummary — the D-217 shape, read back through the boundary
// ---------------------------------------------------------------------------

describe('toRunSummary', () => {
  it('maps the full summary: verdict, counts, details, id-keyed rows', () => {
    const view = toRunSummary(wireSummary({}), null)
    expect(view.runId).toBe('0197c0b1-0aaa-7000-8000-000000007000')
    expect(view.verdict).toBe('success')
    expect(view.startedAt).toBe('2026-11-17T12:00:00.000Z')
    expect(view.finishedAt).toBe('2026-11-17T12:00:09.000Z')
    expect(view.counts).toEqual({
      total: 2,
      written: 1,
      unchanged: 1,
      skipped: 0,
      failed: 0,
    })
    expect(view.details).toBeNull()
    expect(view.rows).toHaveLength(2)
    expect(view.rows[0].projectId).toBe('p-written')
    expect(view.rows[0].status).toBe('written')
    expect(view.rows[0].targetPath).toBe('/repos/frontend/AGENTS.md')
    expect(view.rows[0].errorCode).toBeNull()
    expect(view.rows[0].errorMessage).toBeNull()
    expect(view.errorCode).toBeNull()
  })

  it('collapses the optional members to null (the Deserialize half; the two no-code spellings)', () => {
    // The Deserialize half serves `finished_at?`, `details?` and the
    // per-row members as optional: both "no code" spellings (`NULL` and
    // the empty string are the wire's own two — the T-282 seam) arrive
    // as absent/null and map to one "no fact" spelling. The literal is
    // spelled with absent members and cast — the deserialize shape the
    // real read can hand over.
    const wire = {
      run_id: '0197c0b1-0aaa-7000-8000-000000007000',
      verdict: 'aborted',
      started_at: '2026-11-17T12:00:00.000Z',
      projects_total: 1,
      projects_written: 0,
      projects_unchanged: 0,
      projects_skipped: 0,
      projects_failed: 0,
      projects: [
        {
          project_id: 'p-skip',
          status: 'skipped',
        },
      ],
    } as SyncRunSummaryWire
    const view = toRunSummary(wire, null)
    expect(view.finishedAt).toBeNull()
    expect(view.details).toBeNull()
    expect(view.rows[0].targetPath).toBeNull()
    expect(view.rows[0].errorCode).toBeNull()
    expect(view.rows[0].errorMessage).toBeNull()
  })

  it('carries the run-level §10 code the cold-start read adds', () => {
    const view = toRunSummary(wireSummary({ verdict: 'aborted' }), 'E_BACKUP_FAILED')
    expect(view.verdict).toBe('aborted')
    expect(view.errorCode).toBe('E_BACKUP_FAILED')
  })

  it('throws when a success verdict carries a run-level code — a wire lie (round-2 P3-4)', () => {
    // The run-level code is the non-success attempt's member (the wire
    // doc, §7.10): beside a `success` verdict it is contract
    // corruption — the row-level family's throw posture at the run
    // level.
    expect(() => toRunSummary(wireSummary({ verdict: 'success' }), 'E_BACKUP_FAILED')).toThrow(
      /run-level code on a success verdict/,
    )
    // The honest arms stay: null on success, a code on a non-success.
    expect(toRunSummary(wireSummary({ verdict: 'success' }), null).errorCode).toBeNull()
    expect(toRunSummary(wireSummary({ verdict: 'partial' }), 'E_BACKUP_FAILED').errorCode).toBe(
      'E_BACKUP_FAILED',
    )
  })

  it('keeps every per-project row even when the verdict is a stop', () => {
    // The abort keeps phase 1's decided verdicts and leaves the rest
    // `not_started` (the D-131 tail posture) — the view maps rows as
    // they stand, it does not re-derive them.
    const view = toRunSummary(
      wireSummary({
        verdict: 'aborted',
        projects: [
          {
            project_id: 'p-skip',
            status: 'skipped',
            target_path: '/repos/x/AGENTS.md',
            error_code: 'E_PROJECT_UNAVAILABLE',
            error_message: 'folder unavailable',
          },
          {
            project_id: 'p-rest',
            status: 'not_started',
            target_path: '/repos/y/AGENTS.md',
            error_code: null,
            error_message: null,
          },
        ],
      }),
      null,
    )
    expect(view.rows.map((row) => row.status)).toEqual(['skipped', 'not_started'])
    expect(view.rows[0].errorCode).toBe('E_PROJECT_UNAVAILABLE')
  })

  it('throws through an unknown verdict or row status — never renders garbage', () => {
    expect(() => toRunSummary(wireSummary({ verdict: 'finished-ish' }), null)).toThrow(
      'unknown sync run verdict (one of: success, partial, failed, aborted, interrupted)',
    )
    expect(() =>
      toRunSummary(
        wireSummary({
          projects: [
            {
              project_id: 'p',
              status: 'archived',
              target_path: null,
              error_code: null,
              error_message: null,
            },
          ],
        }),
        null,
      ),
    ).toThrow(
      'unknown sync project status (one of: written, unchanged, skipped, failed, not_started)',
    )
  })
})

// ---------------------------------------------------------------------------
// toRunStatus — the panel's between-runs facts (MAIN-024…027)
// ---------------------------------------------------------------------------

describe('toRunStatus', () => {
  it('maps the four facts of the pre-first-sync panel (an honest empty database)', () => {
    const view = toRunStatus({
      is_running: false,
      last_success_finished_at: null,
      last_attempt_partial: false,
      dirty_projects: 0,
    })
    expect(view.isRunning).toBe(false)
    expect(view.lastSuccessAt).toBeNull()
    expect(view.lastSuccessAtLabel).toBeNull()
    expect(view.lastAttemptPartial).toBe(false)
  })

  it('formats the last-success stamp in BOTH forms; the display literal is hand-pinned', () => {
    const view = toRunStatus(
      {
        is_running: true,
        last_success_finished_at: '2026-11-17T13:03:22.123Z',
        last_attempt_partial: true,
        dirty_projects: 3,
      },
      { locale: 'en', timeZone: 'UTC' },
    )
    expect(view.isRunning).toBe(true)
    expect(view.lastSuccessAt).toBe('2026-11-17T13:03:22.123Z')
    // Verified against the date module's documented GMT±hh:mm form.
    expect(view.lastSuccessAtLabel).toBe('Nov 17, 2026, 1:03:22 PM GMT+00:00')
    expect(view.lastAttemptPartial).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// toLastSuccess — the completed-run fold's stamp pair
// ---------------------------------------------------------------------------

describe('toLastSuccess', () => {
  it('builds the same pair shape the status read serves', () => {
    const stamp = toLastSuccess('2026-11-17T13:03:22.123Z', { locale: 'en', timeZone: 'UTC' })
    expect(stamp.raw).toBe('2026-11-17T13:03:22.123Z')
    expect(stamp.label).toBe('Nov 17, 2026, 1:03:22 PM GMT+00:00')
  })
})

// ---------------------------------------------------------------------------
// toProgressView — the live region's facts (SYS-003, MAIN-026)
// ---------------------------------------------------------------------------

describe('toProgressView', () => {
  it('maps the phase word and the k-of-N pair', () => {
    const payload: SyncProgressEventWire = { phase: 'write', done: 2, total: 5 }
    expect(toProgressView(payload)).toEqual({ phase: 'write', done: 2, total: 5 })
  })

  it('maps every §9.4 phase word the wire names (no start member — D-202)', () => {
    for (const phase of ['preflight', 'backups', 'write', 'finish'] as const) {
      expect(toProgressView({ phase, done: 0, total: 1 }).phase).toBe(phase)
    }
  })

  it('throws when the numbers disagree — a wire lie is a contract bug', () => {
    expect(() => toProgressView({ phase: 'write', done: 3, total: 2 })).toThrow(
      /sync progress numbers disagree/,
    )
    expect(() => toProgressView({ phase: 'write', done: -1, total: 2 })).toThrow(
      /sync progress numbers disagree/,
    )
    expect(() => toProgressView({ phase: 'write', done: 0, total: -2 })).toThrow(
      /sync progress numbers disagree/,
    )
  })
})

// ---------------------------------------------------------------------------
// foldDirtyEvent — the state://dirty diff fold (DB-022's payload)
// ---------------------------------------------------------------------------

describe('foldDirtyEvent (the absolute-verdict diff)', () => {
  const payload = (changes: DirtyEventWire['changes']): DirtyEventWire => ({ changes })

  it('admits an id on dirty:true and removes on dirty:false', () => {
    const start = new Set<string>(['a'])
    const afterAdmit = foldDirtyEvent(start, payload([{ project_id: 'b', dirty: true }]))
    expect([...afterAdmit].sort()).toEqual(['a', 'b'])
    const afterRemove = foldDirtyEvent(afterAdmit, payload([{ project_id: 'a', dirty: false }]))
    expect([...afterRemove]).toEqual(['b'])
  })

  it('converges under replay: a repeated diff is idempotent (absolute verdicts)', () => {
    const start = new Set<string>(['a', 'b'])
    const diff = payload([
      { project_id: 'a', dirty: false },
      { project_id: 'c', dirty: true },
    ])
    const once = foldDirtyEvent(start, diff)
    const twice = foldDirtyEvent(once, diff)
    expect([...twice].sort()).toEqual(['b', 'c'])
  })

  it('keeps the LAST change of a duplicate id (one backend pass, one net effect)', () => {
    const next = foldDirtyEvent(
      new Set<string>(),
      payload([
        { project_id: 'a', dirty: true },
        { project_id: 'a', dirty: false },
      ]),
    )
    expect(next.has('a')).toBe(false)
  })

  it('removing an absent id is the converging no-op', () => {
    const start = new Set<string>(['a'])
    const next = foldDirtyEvent(start, payload([{ project_id: 'ghost', dirty: false }]))
    expect([...next]).toEqual(['a'])
  })

  it('returns the same set for an empty diff (the wire never emits one, the fold does not lie)', () => {
    const start = new Set<string>(['a'])
    expect(foldDirtyEvent(start, payload([]))).toBe(start)
  })

  it('never mutates the input set (the store replaces wholesale)', () => {
    const start = new Set<string>(['a'])
    foldDirtyEvent(start, payload([{ project_id: 'b', dirty: true }]))
    expect([...start]).toEqual(['a'])
  })
})

// ---------------------------------------------------------------------------
// toDirtyRows — the join with the projects store's columns
// ---------------------------------------------------------------------------

describe('toDirtyRows (MAIN-026, the cross-store join)', () => {
  /** Column stand-ins: the join reads id and name alone. */
  function column(id: string, name: string): ProjectColumn {
    return {
      id,
      name,
      label: 'XX',
      color: '#000000',
      status: 'dirty',
      unavailableReason: null,
      dirty: true,
      externalChanged: false,
      fileDeleted: false,
      unwatchedReason: null,
      lastSyncedAt: null,
      syncedAt: null,
    }
  }

  it('yields one row per dirty id, in the columns wire order (ALG-001)', () => {
    const columns = [column('c1', 'zeta'), column('c2', 'alpha'), column('c3', 'middle')]
    const rows = toDirtyRows(columns, new Set(['c3', 'c1']))
    expect(rows.map((row) => row.id)).toEqual(['c1', 'c3'])
    expect(rows[0].name).toBe('zeta')
    expect(rows[1].name).toBe('middle')
  })

  it('drops an id the columns do not hold (the benign race; the read is the truth)', () => {
    const rows = toDirtyRows([column('c1', 'one')], new Set(['c1', 'ghost']))
    expect(rows.map((row) => row.id)).toEqual(['c1'])
  })

  it('keeps same-named projects distinct — the join is by id alone', () => {
    const columns = [column('id-a', 'twin'), column('id-b', 'twin')]
    const rows = toDirtyRows(columns, new Set(['id-a', 'id-b']))
    expect(rows.map((row) => row.id)).toEqual(['id-a', 'id-b'])
    expect(rows.every((row) => row.name === 'twin')).toBe(true)
  })

  it('carries the display name the dialog renders, nothing more', () => {
    const rows = toDirtyRows([column('c1', 'frontend')], new Set(['c1']))
    expect(rows[0]).toEqual({ id: 'c1', name: 'frontend' })
  })
})

// ---------------------------------------------------------------------------
// toErrorCode / toSummaryDisplayRows — the summary window's fold
// (T-203, D-357)
// ---------------------------------------------------------------------------

describe('toErrorCode (the closed §10 vocabulary)', () => {
  it('maps codes from every corner of the §10 table, and only those', () => {
    expect(toErrorCode('E_SYNC_RUNNING')).toBe('E_SYNC_RUNNING')
    expect(toErrorCode('E_PROJECT_UNAVAILABLE')).toBe('E_PROJECT_UNAVAILABLE')
    expect(toErrorCode('E_WRITE_FAILED')).toBe('E_WRITE_FAILED')
    expect(toErrorCode('E_RESTORE_SOURCE_MISSING')).toBe('E_RESTORE_SOURCE_MISSING')
  })

  it('throws on a literal outside the vocabulary — a contract bug, class-only (rule 8, D-452)', () => {
    expect(() => toErrorCode('E_SOMETHING_ELSE')).toThrow('unknown error code: not a §10 code')
  })
})

describe('toSummaryDisplayRows (OUT-009, the summary table fold)', () => {
  /** Column stand-ins: the join reads id and name alone. */
  function column(id: string, name: string): ProjectColumn {
    return {
      id,
      name,
      label: 'XX',
      color: '#000000',
      status: 'ok',
      unavailableReason: null,
      dirty: false,
      externalChanged: false,
      fileDeleted: false,
      unwatchedReason: null,
      lastSyncedAt: null,
      syncedAt: null,
    }
  }

  /** A store run row with the optional members stated. */
  function runRow(
    overrides: Partial<SyncRunProjectRow> & Pick<SyncRunProjectRow, 'projectId' | 'status'>,
  ): SyncRunProjectRow {
    return {
      targetPath: `/repos/${overrides.projectId}/AGENTS.md`,
      errorCode: null,
      errorMessage: null,
      ...overrides,
    }
  }

  it('joins the columns by id, keeping the run rows wire order', () => {
    const rows = toSummaryDisplayRows(
      [
        runRow({ projectId: 'c2', status: 'written' }),
        runRow({ projectId: 'c1', status: 'unchanged' }),
      ],
      [column('c1', 'alpha'), column('c2', 'zeta')],
      'Archived project',
    )
    expect(rows.map((row) => row.projectId)).toEqual(['c2', 'c1'])
    expect(rows.map((row) => row.project)).toEqual(['zeta', 'alpha'])
  })

  it('renders the archived row with the fallback label — it never vanishes (OUT-009 counts every project)', () => {
    const rows = toSummaryDisplayRows(
      [runRow({ projectId: 'gone', status: 'written' })],
      [column('c1', 'alpha')],
      'Archived project',
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].projectId).toBe('gone')
    expect(rows[0].project).toBe('Archived project')
  })

  it('carries the refusal facts verbatim on the coded rows, narrowed to the closed union', () => {
    const rows = toSummaryDisplayRows(
      [
        runRow({
          projectId: 'c1',
          status: 'skipped',
          targetPath: '/repos/gone/AGENTS.md',
          errorCode: 'E_PROJECT_UNAVAILABLE',
          errorMessage: 'folder unavailable',
        }),
        runRow({
          projectId: 'c2',
          status: 'failed',
          errorCode: 'E_WRITE_FAILED',
          errorMessage: null,
        }),
      ],
      [column('c1', 'alpha'), column('c2', 'zeta')],
      'Archived project',
    )
    expect(rows[0]).toEqual({
      projectId: 'c1',
      status: 'skipped',
      project: 'alpha',
      targetFile: '/repos/gone/AGENTS.md',
      reason: 'folder unavailable',
      code: 'E_PROJECT_UNAVAILABLE',
    })
    // A null message crosses as null — the cell renders the em-dash;
    // the failed row's narrowed code is the union's coded arm.
    expect(rows[1]).toEqual({
      projectId: 'c2',
      status: 'failed',
      project: 'zeta',
      targetFile: '/repos/c2/AGENTS.md',
      reason: null,
      code: 'E_WRITE_FAILED',
    })
  })

  it('carries a null target path on a not_started row (the undecided rest of a stop)', () => {
    const rows = toSummaryDisplayRows(
      [runRow({ projectId: 'c1', status: 'not_started', targetPath: null })],
      [column('c1', 'alpha')],
      'Archived project',
    )
    expect(rows[0].status).toBe('not_started')
    expect(rows[0].targetFile).toBeNull()
    expect(rows[0].reason).toBeNull()
  })

  it('throws when a skipped/failed row lacks its code — a wire lie', () => {
    expect(() =>
      toSummaryDisplayRows(
        [runRow({ projectId: 'c1', status: 'failed', errorCode: null })],
        [column('c1', 'alpha')],
        'Archived project',
      ),
    ).toThrow(/failed without its error code/)
  })

  it('throws when an undecided row carries refusal facts — a wire lie', () => {
    expect(() =>
      toSummaryDisplayRows(
        [runRow({ projectId: 'c1', status: 'written', errorCode: 'E_WRITE_FAILED' })],
        [column('c1', 'alpha')],
        'Archived project',
      ),
    ).toThrow(/written with refusal facts/)
    expect(() =>
      toSummaryDisplayRows(
        [runRow({ projectId: 'c1', status: 'not_started', errorMessage: 'class-only line' })],
        [column('c1', 'alpha')],
        'Archived project',
      ),
    ).toThrow(/not_started with refusal facts/)
  })

  it('throws through an unknown code literal — never renders garbage', () => {
    expect(() =>
      toSummaryDisplayRows(
        [runRow({ projectId: 'c1', status: 'skipped', errorCode: 'E_SOMETHING_ELSE' })],
        [column('c1', 'alpha')],
        'Archived project',
      ),
    ).toThrow('unknown error code: not a §10 code')
  })

  it('throws when the run rows repeat a project id — the schema lie never renders (round-2 P3-5)', () => {
    // sync_run_projects' PRIMARY KEY (sync_run_id, project_id) makes
    // the arm unreachable through the backend; the mapper guards it
    // anyway (the D-277 posture): a repeat would break OUT-009's
    // one-row-per-project AC and duplicate the render keys.
    expect(() =>
      toSummaryDisplayRows(
        [
          runRow({ projectId: 'c1', status: 'written' }),
          runRow({ projectId: 'c1', status: 'failed', errorCode: 'E_WRITE_FAILED' }),
        ],
        [column('c1', 'alpha')],
        'Archived project',
      ),
    ).toThrow(/repeat a project id/)
  })

  it('keeps same-named projects distinct rows — the join is by id alone', () => {
    const rows = toSummaryDisplayRows(
      [
        runRow({ projectId: 'id-a', status: 'written' }),
        runRow({ projectId: 'id-b', status: 'failed', errorCode: 'E_WRITE_FAILED' }),
      ],
      [column('id-a', 'twin'), column('id-b', 'twin')],
      'Archived project',
    )
    expect(rows).toHaveLength(2)
    expect(rows.every((row) => row.project === 'twin')).toBe(true)
    expect(rows.map((row) => row.projectId)).toEqual(['id-a', 'id-b'])
  })
})
