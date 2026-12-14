// The archived-views mapper's pins (T-481, D-446): the oracles are
// the wire answer's own fields (path/origin verbatim) and the archive
// stamp through `formatDate` pinned to exact literals under an
// explicit locale+zone (the excluded-views mapper precedent). The
// mapper is pure — no Vue, no IPC.
import { describe, expect, it } from 'vitest'
import { archivedRowFacts, type ArchivedRowFacts } from './archived-views'
import type { ProjectDtoWire } from '../../ipc/contract'

/** A hand-built wire answer: the `project_get` field set over one
 * archived row, the stamp in the DB-002 UTC shape. */
function answerOf(overrides: Partial<ProjectDtoWire>): ProjectDtoWire {
  return {
    id: '0195ae7e-8a10-7cc1-bc21-3f6d5a9e0001',
    name: 'Old CRM',
    label: 'OLDCR',
    color: 'teal',
    description: '',
    path: '/home/dev/src/old-crm',
    added_via: 'scan',
    scheme: 'A',
    base_name: 'AGENTS.md',
    extra_local: { enabled: false, position: 'end' },
    extra_project: { enabled: false, position: 'end' },
    state: 'archived',
    archived_at: '2026-11-03T09:30:00.000Z',
    last_synced_at: '2026-11-01T04:05:06.000Z',
    sort_order: 2,
    ...overrides,
  }
}

describe('archivedRowFacts — the `project_get` answer to the facts form (D-446 reading 1)', () => {
  it('maps the path and origin verbatim and pins the stamp date under an explicit locale+zone', () => {
    const facts = archivedRowFacts(answerOf({}), { locale: 'en', timeZone: 'Europe/Prague' })

    const expected: ArchivedRowFacts = {
      path: '/home/dev/src/old-crm',
      origin: 'scan',
      archivedAt: 'Nov 3, 2026',
    }
    expect(facts).toEqual(expected)
  })

  it('the stamp is date-only: no time, no zone marker', () => {
    // The D-10 screens' one stamp idiom (the mock-up's '3 Nov 2026',
    // the excluded twin's ruling — D-446 reading 2): a formatDateTime
    // swap would append the clock and the zone.
    const facts = archivedRowFacts(answerOf({}), { locale: 'en', timeZone: 'Europe/Prague' })
    expect(facts.archivedAt).toBe('Nov 3, 2026')
    expect(facts.archivedAt).not.toMatch(/\d:\d|GMT|UTC|[+-]\d{2}/)
  })

  it('a null stamp maps to null — the date-less arm, never a fabricated day', () => {
    const facts = archivedRowFacts(answerOf({ state: 'active', archived_at: null }), {
      locale: 'en',
      timeZone: 'UTC',
    })
    expect(facts.archivedAt).toBeNull()
  })

  it('a malformed stored stamp degrades to the null arm — the row keeps its facts (the round-1 P2-2)', () => {
    // The column is plain TEXT and the DB-014 verifier checks
    // NULL/state coherence, not the format — a corrupted stamp is a
    // reachable wire value. The T-463 drifted-literal posture: the
    // bad member renders nothing (the date-less arm), the good
    // members (path, origin) survive it.
    const facts = archivedRowFacts(answerOf({ archived_at: 'not-a-timestamp' }), {
      locale: 'en',
      timeZone: 'UTC',
    })
    expect(facts.archivedAt).toBeNull()
    expect(facts.path).toBe('/home/dev/src/old-crm')
    expect(facts.origin).toBe('scan')
  })

  it('the stamp keeps the day the wire named under a zone that shifts it', () => {
    // `2026-11-03T20:00:00Z` is 21:00 Nov 3 in Prague (UTC+1) and
    // 05:00 Nov 4 in Tokyo (UTC+9) — the zone the user sits in
    // decides which DAY the calendar renders (formatDate's own
    // contract; the row was archived on the wall clock the user
    // lived).
    const pragueDay = archivedRowFacts(answerOf({ archived_at: '2026-11-03T20:00:00.000Z' }), {
      locale: 'en',
      timeZone: 'Europe/Prague',
    })
    expect(pragueDay.archivedAt).toBe('Nov 3, 2026')
    const tokyoDay = archivedRowFacts(answerOf({ archived_at: '2026-11-03T20:00:00.000Z' }), {
      locale: 'en',
      timeZone: 'Asia/Tokyo',
    })
    expect(tokyoDay.archivedAt).toBe('Nov 4, 2026')
  })
})
