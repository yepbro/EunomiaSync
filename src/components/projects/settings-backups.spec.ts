// The Backups tab's pure layer pins (T-164, D-308): the size
// formatter's table at both bounds (the grouping, the saturation
// ceiling, the near-boundary characterization, the locale
// pass-through, the RangeError arms) and the wire→view mapper's
// hand-pinned stamps — the oracles are the spec literals and the
// DB-002 UTC stamps + named zones, never the implementation's own
// output. Vitest runs against the mock IPC backend (vite.config.ts's
// env); this file touches none of it (pure module).
import { describe, expect, it } from 'vitest'
import type { BackupCopyRecord } from '../../bindings'
import { backupRowViews, formatBackupSize } from './settings-backups'

describe('formatBackupSize', () => {
  // The byte range and the unit ladder, en-US explicit (the tests pin
  // the locale; production passes none — the system locale).
  it('renders the 1024-step ladder with at most one fraction digit', () => {
    const table: readonly [number, string][] = [
      [0, '0 B'],
      [1, '1 B'],
      [512, '512 B'],
      [1023, '1,023 B'], // the grouping at the ladder's top step
      [1024, '1 KB'],
      [1536, '1.5 KB'],
      [8601, '8.4 KB'], // the prototype's own shape (app.js sizes[i])
      [8192, '8 KB'],
      [1048576, '1 MB'],
      [1073741824, '1 GB'],
      // The wire's saturation ceiling (D-049/D-193: size_bytes is a
      // u32 saturated at u32::MAX) — the largest output the contract
      // can serve, and the reason the ladder stops at GB.
      [4294967295, '4 GB'],
    ]
    for (const [bytes, display] of table) {
      expect(formatBackupSize(bytes, 'en')).toBe(display)
    }
  })

  it('picks the unit BEFORE rounding — the near-boundary characterization', () => {
    // A byte under 1 MiB still names the smaller unit: the honest
    // arithmetic ("1,024 KB"), not the Finder-style rounding.
    expect(formatBackupSize(2 ** 20 - 1, 'en')).toBe('1,024 KB')
    expect(formatBackupSize(2 ** 30 - 1, 'en')).toBe('1,024 MB')
  })

  it('passes the locale through to the number, keeping the unit literal', () => {
    expect(formatBackupSize(1536, 'de')).toBe('1,5 KB')
    expect(formatBackupSize(1023, 'de')).toBe('1.023 B')
  })

  it('refuses a negative or non-integer byte count — a caller bug, loud', () => {
    expect(() => formatBackupSize(-1, 'en')).toThrow(RangeError)
    expect(() => formatBackupSize(1.5, 'en')).toThrow(RangeError)
    expect(() => formatBackupSize(Number.NaN, 'en')).toThrow(RangeError)
  })
})

describe('backupRowViews', () => {
  // The stamp literals are the mock world's own era (the fixture
  // builder's BASE + offsets); the zone is pinned explicitly so the
  // hand-written expectations are exact. 2026-11-20T00:05:00Z is
  // Nov 19 16:05 in PST (UTC−8 — November is standard time).
  const OPTIONS = { locale: 'en', timeZone: 'America/Los_Angeles' } as const

  const rowOf = (overrides: Partial<BackupCopyRecord>): BackupCopyRecord => ({
    id: 'row-1',
    sync_run_id: 'run-9',
    source_path: '/repo/AGENTS.md',
    backup_path: 'backups/p__s/AGENTS.md.20261120T000500000Z.00000001.bak',
    size_bytes: 8601,
    status: 'ok',
    created_at: '2026-11-20T00:05:00Z',
    ...overrides,
  })

  it('maps the four BKP-004 facts onto the view, stamps hand-pinned', () => {
    const [view] = backupRowViews([rowOf({})], OPTIONS)
    expect(view).toBeDefined()
    expect(view!.id).toBe('row-1')
    expect(view!.when).toBe('Nov 19, 2026, 4:05:00 PM GMT-08:00')
    expect(view!.date).toBe('Nov 19, 2026')
    expect(view!.file).toBe('/repo/AGENTS.md')
    expect(view!.size).toBe('8.4 KB')
    expect(view!.run).toBe('run-9')
  })

  it('keeps the swept-run null as null — the honest cell, not a guess', () => {
    const [view] = backupRowViews([rowOf({ sync_run_id: null })], OPTIONS)
    expect(view!.run).toBeNull()
  })

  it('preserves the wire row order — no client re-sort', () => {
    // Scrambled on purpose: the OLDER row arrives first, and the view
    // must carry exactly that order (a re-sort would mask a wire lie).
    const views = backupRowViews(
      [
        rowOf({ id: 'older', created_at: '2026-11-01T00:00:00Z' }),
        rowOf({ id: 'newer', created_at: '2026-11-20T00:05:00Z' }),
      ],
      OPTIONS,
    )
    expect(views.map((view) => view.id)).toEqual(['older', 'newer'])
  })

  it('renders each row over its own row facts, not the first row’s', () => {
    const views = backupRowViews(
      [
        rowOf({ id: 'a', size_bytes: 64, sync_run_id: null }),
        rowOf({ id: 'b', size_bytes: 256, sync_run_id: 'run-2' }),
      ],
      OPTIONS,
    )
    expect(views[0]!.size).toBe('64 B')
    expect(views[0]!.run).toBeNull()
    expect(views[1]!.size).toBe('256 B')
    expect(views[1]!.run).toBe('run-2')
  })
})
