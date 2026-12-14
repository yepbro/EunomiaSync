// The wire → view-model mapper spec (T-153; the boundary rule's
// "табличные тесты"). The oracle is independent everywhere: the status
// table's expectations are the spec's own state names (MAIN-028), the
// stamp literal is a hand-pinned `formatDateTime` rendering verified
// against UI-020 (local wall time + the zone, en/UTC), and the order
// pin is ALG-001's read-order rule — none of them mirror the code.
//
// The identity rule's negative is pinned here too: both event folds
// (availability, and T-178's file-changed) are keyed by the wire's
// `project_id` and nothing in this module ever compares display names.

import { describe, expect, it } from 'vitest'
import type { ProjectColumnEntryWire, ProjectFileChangeWire } from '../../ipc/contract'
import {
  applyAvailabilityChange,
  applyProjectFileChange,
  toArchivedRows,
  toColumnStatus,
  toProjectColumn,
  toProjectList,
  type AvailabilityChangeWire,
  type ColumnVerdicts,
} from './mappers'
import type { ProjectColumn, ProjectStatus } from './types'

/** A wire entry with every field stated (the mock's toColumnEntry shape). */
function wireEntry(overrides: Partial<ProjectColumnEntryWire>): ProjectColumnEntryWire {
  return {
    id: '0197c0b1-0000-7000-8000-000000000001',
    name: 'frontend',
    label: 'FE',
    color: '#1e6b52',
    description: '',
    path: '/home/dev/repos/frontend',
    added_via: 'manual',
    scheme: 'A',
    base_name: 'AGENTS.md',
    extra_local: { enabled: false, position: 'end' },
    extra_project: { enabled: false, position: 'end' },
    archived_at: null,
    sort_order: 1,
    state: 'active',
    available: true,
    unavailable_reason: null,
    dirty: false,
    external_changed: false,
    file_deleted: false,
    unwatched_reason: null,
    last_synced_at: null,
    ...overrides,
  }
}

/** A view-model to fold an availability change into. */
function cleanColumn(): ProjectColumn {
  return toProjectColumn(
    wireEntry({
      id: '0197c0b1-0000-7000-8000-000000000009',
      name: 'backend',
      dirty: true,
      last_synced_at: '2026-11-17T13:03:22.123Z',
    }),
    { locale: 'en', timeZone: 'UTC' },
  )
}

// ---------------------------------------------------------------------------
// toColumnStatus — the MAIN-028 precedence table
// ---------------------------------------------------------------------------

describe('toColumnStatus (MAIN-028: the header shows ONE state)', () => {
  const cases: readonly {
    readonly verdicts: ColumnVerdicts
    readonly expected: ProjectStatus
    readonly because: string
  }[] = [
    { verdicts: v(), expected: 'ok', because: 'no verdict holds — the clean column' },
    { verdicts: v({ dirty: true }), expected: 'dirty', because: 'DB-021: unsynced changes' },
    {
      verdicts: v({ external_changed: true }),
      expected: 'external',
      because: 'SYS-008: modified outside the app',
    },
    {
      verdicts: v({ file_deleted: true }),
      expected: 'deleted',
      because: 'SYS-009: the target file is gone',
    },
    {
      verdicts: v({ available: false, unavailable_reason: 'missing' }),
      expected: 'unavailable',
      because: 'D-084/D-09: the folder is unreachable',
    },
    {
      verdicts: v({ dirty: true, external_changed: true }),
      expected: 'external',
      because: 'SYS-008: dirty and external are independent; external shows first',
    },
    {
      verdicts: v({ file_deleted: true, dirty: true }),
      expected: 'deleted',
      because: 'deleted beats dirty',
    },
    {
      verdicts: v({ file_deleted: true, external_changed: true, dirty: true }),
      expected: 'deleted',
      because: 'deleted beats external and dirty',
    },
    {
      verdicts: v({
        available: false,
        unavailable_reason: 'not_readable',
        dirty: true,
        external_changed: true,
        file_deleted: true,
      }),
      expected: 'unavailable',
      because: 'D-09: the sync skips an unavailable project — nothing else matters',
    },
  ]

  for (const { verdicts, expected, because } of cases) {
    it(`maps ${describeVerdicts(verdicts)} to ${expected} — ${because}`, () => {
      expect(toColumnStatus(verdicts)).toBe(expected)
    })
  }
})

/** Builds verdicts from the clean baseline (the table's brevity helper). */
function v(overrides: Partial<ColumnVerdicts> = {}): ColumnVerdicts {
  return {
    available: true,
    unavailable_reason: null,
    dirty: false,
    external_changed: false,
    file_deleted: false,
    ...overrides,
  }
}

/** Names the non-default verdicts of a table row (failure diagnostics). */
function describeVerdicts(verdicts: ColumnVerdicts): string {
  const parts: string[] = []
  if (!verdicts.available) parts.push(`unavailable (${String(verdicts.unavailable_reason)})`)
  if (verdicts.dirty) parts.push('dirty')
  if (verdicts.external_changed) parts.push('external')
  if (verdicts.file_deleted) parts.push('file deleted')
  return parts.length === 0 ? 'a clean row' : parts.join(' + ')
}

// ---------------------------------------------------------------------------
// toProjectColumn / toProjectList — the field mapping and the order rule
// ---------------------------------------------------------------------------

describe('toProjectColumn', () => {
  it('carries the wire facts verbatim and derives the status', () => {
    const column = toProjectColumn(
      wireEntry({
        dirty: true,
        unwatched_reason: 'limit',
        last_synced_at: '2026-11-17T13:03:22.123Z',
      }),
      { locale: 'en', timeZone: 'UTC' },
    )
    expect(column.id).toBe('0197c0b1-0000-7000-8000-000000000001')
    expect(column.name).toBe('frontend')
    expect(column.label).toBe('FE')
    expect(column.color).toBe('#1e6b52')
    expect(column.status).toBe('dirty')
    expect(column.unavailableReason).toBeNull()
    expect(column.dirty).toBe(true)
    expect(column.externalChanged).toBe(false)
    expect(column.fileDeleted).toBe(false)
    expect(column.unwatchedReason).toBe('limit')
    // UI-020: local wall time with the zone — the hand-pinned literal
    // (verified against the date module's documented GMT±hh:mm form).
    expect(column.syncedAt).toBe('Nov 17, 2026, 1:03:22 PM GMT+00:00')
    // The raw instant rides beside the display form (MAIN-028's short
    // sub-line is the adopting card's rendering over THIS value).
    expect(column.lastSyncedAt).toBe('2026-11-17T13:03:22.123Z')
  })

  it('carries the unavailability reason and the unavailable status', () => {
    const column = toProjectColumn(
      wireEntry({ available: false, unavailable_reason: 'no_git_entry' }),
    )
    expect(column.status).toBe('unavailable')
    expect(column.unavailableReason).toBe('no_git_entry')
  })

  it('leaves the stamp null before the first sync — no fabricated date (OUT-020)', () => {
    const column = toProjectColumn(wireEntry({ last_synced_at: null }))
    expect(column.syncedAt).toBeNull()
    expect(column.lastSyncedAt).toBeNull()
  })
})

describe('toProjectList (ALG-001: the wire order is the contract)', () => {
  it('preserves the wire order — never re-sorts', () => {
    const first = wireEntry({ id: 'id-1', name: 'alpha' })
    const second = wireEntry({ id: 'id-2', name: 'beta', dirty: true })
    const third = wireEntry({ id: 'id-3', name: 'gamma', available: false })
    // Deliberately not alphabetical: the mapper maps, it does not order.
    const list = toProjectList([second, third, first])
    expect(list.map((column) => column.id)).toEqual(['id-2', 'id-3', 'id-1'])
    expect(list[0].status).toBe('dirty')
    expect(list[1].status).toBe('unavailable')
    expect(list[2].status).toBe('ok')
  })

  it('maps an empty answer to an empty list', () => {
    expect(toProjectList([])).toEqual([])
  })
})

describe('toArchivedRows (T-439/D-396 reading 1: the include_archived fold)', () => {
  it('keeps the archived rows only, in the served order, with the three identity facts', () => {
    const active = wireEntry({ id: 'id-a', name: 'active-one', color: '#1e6b52' })
    const archivedFirst = wireEntry({
      id: 'id-b',
      name: 'old-one',
      color: '#8b5cf6',
      state: 'archived',
    })
    const archivedSecond = wireEntry({
      id: 'id-c',
      name: 'older-two',
      color: '#f59e0b',
      state: 'archived',
      dirty: true,
      available: false,
    })
    const rows = toArchivedRows([active, archivedFirst, archivedSecond])
    expect(rows).toEqual([
      { id: 'id-b', name: 'old-one', color: '#8b5cf6' },
      { id: 'id-c', name: 'older-two', color: '#f59e0b' },
    ])
  })

  it('maps an answer with no archived rows to an empty list', () => {
    expect(toArchivedRows([wireEntry({ id: 'id-a', name: 'active-one' })])).toEqual([])
    expect(toArchivedRows([])).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// applyAvailabilityChange — the state://project-availability fold, by id
// ---------------------------------------------------------------------------

describe('applyAvailabilityChange (D-112: the verdict pair alone moves)', () => {
  it('flips a dirty project to unavailable and KEEPS the dirty flag', () => {
    const column = cleanColumn()
    const result = applyAvailabilityChange(
      column,
      change('0197c0b1-0000-7000-8000-000000000009', false, 'missing'),
    )
    expect(result.status).toBe('unavailable')
    expect(result.unavailableReason).toBe('missing')
    expect(result.dirty).toBe(true)
    expect(result.externalChanged).toBe(false)
    expect(result.fileDeleted).toBe(false)
    // The stamp and the identity survive the fold untouched.
    expect(result.syncedAt).toBe(column.syncedAt)
    expect(result.id).toBe(column.id)
    expect(result.name).toBe(column.name)
  })

  it('recomputes on recovery: a still-dirty project returns to dirty, never to ok', () => {
    const column = cleanColumn()
    const unavailable = applyAvailabilityChange(column, change(column.id, false, 'missing'))
    const recovered = applyAvailabilityChange(unavailable, change(column.id, true, null))
    expect(recovered.status).toBe('dirty')
    expect(recovered.unavailableReason).toBeNull()
  })

  it('recovers a clean project to ok', () => {
    const column = toProjectColumn(wireEntry({ id: 'id-ok', name: 'docs' }))
    const down = applyAvailabilityChange(column, change('id-ok', false, 'not_a_directory'))
    expect(down.status).toBe('unavailable')
    const up = applyAvailabilityChange(down, change('id-ok', true, null))
    expect(up.status).toBe('ok')
  })

  it('is pure: the input column is not mutated', () => {
    const column = cleanColumn()
    const result = applyAvailabilityChange(column, change(column.id, false, 'missing'))
    expect(result).not.toBe(column)
    expect(column.status).toBe('dirty')
    expect(column.unavailableReason).toBeNull()
  })
})

/** A wire change entry (the event diff's shape, D-112). */
function change(
  projectId: string,
  available: boolean,
  unavailableReason: string | null,
): AvailabilityChangeWire {
  return { project_id: projectId, available, unavailable_reason: unavailableReason }
}

// ---------------------------------------------------------------------------
// applyProjectFileChange — the state://file-changed fold, by id (T-178)
// ---------------------------------------------------------------------------

/** A wire change entry of the file-changed diff (the §5.7 flag pair). */
function fileChange(
  projectId: string,
  externalChanged: boolean,
  fileDeleted: boolean,
): ProjectFileChangeWire {
  return { project_id: projectId, external_changed: externalChanged, file_deleted: fileDeleted }
}

describe('applyProjectFileChange (T-178: the §5.7 pair alone moves)', () => {
  it('flips a dirty column to external and KEEPS the dirty flag (SYS-008: the states never mix)', () => {
    const column = cleanColumn()
    const result = applyProjectFileChange(column, fileChange(column.id, true, false))
    expect(result.status).toBe('external')
    expect(result.externalChanged).toBe(true)
    expect(result.fileDeleted).toBe(false)
    expect(result.dirty).toBe(true)
    // The stamp and the identity survive the fold untouched.
    expect(result.syncedAt).toBe(column.syncedAt)
    expect(result.id).toBe(column.id)
    expect(result.name).toBe(column.name)
  })

  it('a cleared external verdict falls back to dirty — never to ok blindly', () => {
    const column = cleanColumn()
    const marked = applyProjectFileChange(column, fileChange(column.id, true, false))
    expect(marked.status).toBe('external')
    const cleared = applyProjectFileChange(marked, fileChange(column.id, false, false))
    expect(cleared.status).toBe('dirty')
    expect(cleared.externalChanged).toBe(false)
  })

  it('a deleted target outranks the held flags (the MAIN-028 precedence)', () => {
    const column = cleanColumn()
    const result = applyProjectFileChange(column, fileChange(column.id, true, true))
    expect(result.status).toBe('deleted')
    expect(result.fileDeleted).toBe(true)
    expect(result.dirty).toBe(true)
  })

  it('an unavailable column stays unavailable — the flags record, the precedence holds', () => {
    const column = toProjectColumn(
      wireEntry({ id: 'id-off', name: 'docs', available: false, unavailable_reason: 'missing' }),
    )
    const result = applyProjectFileChange(column, fileChange('id-off', true, false))
    expect(result.status).toBe('unavailable')
    expect(result.unavailableReason).toBe('missing')
    expect(result.externalChanged).toBe(true)
  })

  it('a clean column recovers to ok when both flags clear', () => {
    const column = toProjectColumn(wireEntry({ id: 'id-ok', name: 'docs' }))
    expect(column.status).toBe('ok')
    const cleared = applyProjectFileChange(column, fileChange('id-ok', false, false))
    expect(cleared.status).toBe('ok')
    expect(cleared.externalChanged).toBe(false)
    expect(cleared.fileDeleted).toBe(false)
  })

  it('is pure: the input column is not mutated', () => {
    const column = cleanColumn()
    const result = applyProjectFileChange(column, fileChange(column.id, true, false))
    expect(result).not.toBe(column)
    expect(column.status).toBe('dirty')
    expect(column.externalChanged).toBe(false)
    expect(column.fileDeleted).toBe(false)
  })
})
