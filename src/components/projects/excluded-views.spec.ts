// The excluded-views mapper's pins (T-167, D-310 reading 5): the
// oracles are the wire row's own fields (id/path/reason verbatim), the
// served order preserved as served, and the "Added <date>" stamp
// through `formatDate` pinned to exact literals under an explicit
// locale+zone (the settings-backups mapper precedent). The mapper is
// pure — no Vue, no IPC.
import { describe, expect, it } from 'vitest'
import { excludedRowViews, type ExcludedRowView } from './excluded-views'
import type { ExclusionEntry } from '../../ipc/contract'

/** A hand-built wire row: the §6.2 shape with the DDL's own reason
 * members. */
function rowOf(overrides: Partial<ExclusionEntry>): ExclusionEntry {
  return {
    id: '0195ae7e-8a10-7cc1-bc21-3f6d5a9e0001',
    path: '/home/dev/src/excluded/old-sandbox-0',
    path_key: '/home/dev/src/excluded/old-sandbox-0',
    reason: 'removed_scanned',
    created_at: '2026-11-05T12:00:00.000Z',
    ...overrides,
  }
}

describe('excludedRowViews — the wire row to the display form (D-310 reading 5)', () => {
  it('maps the fields verbatim and pins the date literal under an explicit locale+zone', () => {
    const views = excludedRowViews(
      [
        rowOf({}),
        rowOf({
          id: '0195ae7e-8a10-7cc1-bc21-3f6d5a9e0002',
          path: '/home/dev/vendor-legacy',
          path_key: '/home/dev/vendor-legacy',
          reason: 'manual',
        }),
      ],
      { locale: 'en', timeZone: 'Europe/Prague' },
    )

    const expected: readonly ExcludedRowView[] = [
      {
        id: '0195ae7e-8a10-7cc1-bc21-3f6d5a9e0001',
        path: '/home/dev/src/excluded/old-sandbox-0',
        reason: 'removed_scanned',
        date: 'Nov 5, 2026',
      },
      {
        id: '0195ae7e-8a10-7cc1-bc21-3f6d5a9e0002',
        path: '/home/dev/vendor-legacy',
        reason: 'manual',
        date: 'Nov 5, 2026',
      },
    ]
    expect(views).toEqual(expected)
  })

  it('preserves the served order — oldest first as the wire answers, never re-sorted', () => {
    // The wire's stable order is `created_at`, id second (the bindings'
    // own note): this list is already oldest-first, and the mapper must
    // hand it through untouched — a newest-first client re-sort would
    // mask a wire-order lie.
    const served = [
      rowOf({ id: 'a-old', created_at: '2026-10-20T09:00:00.000Z' }),
      rowOf({ id: 'b-mid', reason: 'manual', created_at: '2026-11-01T09:00:00.000Z' }),
      rowOf({ id: 'c-new', created_at: '2026-11-05T09:00:00.000Z' }),
    ]
    const views = excludedRowViews(served, { locale: 'en', timeZone: 'UTC' })
    expect(views.map((view) => view.id)).toEqual(['a-old', 'b-mid', 'c-new'])
  })

  it('the stamp is date-only: no time, no zone marker', () => {
    // The mock-up's "Added 5 Nov 2026" fact — formatDate's contract (a
    // date carries no wall time to qualify); a formatDateTime swap
    // would append the clock and the zone.
    const views = excludedRowViews([rowOf({})], { locale: 'en', timeZone: 'Europe/Prague' })
    expect(views[0]?.date).toBe('Nov 5, 2026')
    expect(views[0]?.date).not.toMatch(/\d:\d|GMT|UTC|[+-]\d{2}/)
  })

  it('an empty served list maps to an empty view list', () => {
    expect(excludedRowViews([], { locale: 'en', timeZone: 'UTC' })).toEqual([])
  })
})
