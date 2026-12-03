// The scan answer's mapping table tests (T-158, PRJ-002): the
// completed `scan_start` answer folds into the three groups the
// window renders. The oracles are the wire docs' own sentences — the
// class table ("PRJ-002's New group" / "Already added" / "Skipped
// with the restore offer" / "In project_exclusions"), the skip
// vocabulary, and the display-order delegation ("the UI sorts for
// display") — not the mapper's code paths.
import { describe, expect, it } from 'vitest'
import { toScanResults } from './scan-mappers'
import type { ScanRunOutcomeWire, ScanSkipWire, ScannedRepository } from '../../ipc/contract'

/** A completed answer over the given lists (the counters ride along
 * unchecked — the mapping reads only repositories/skipped). */
const completed = (
  repositories: ScannedRepository[],
  skipped: ScanSkipWire[],
): Extract<ScanRunOutcomeWire, { outcome: 'completed' }> => ({
  outcome: 'completed',
  checked: 100,
  found: repositories.length,
  repositories,
  skipped,
})

const repo = (path: string, cls: ScannedRepository['class']): ScannedRepository => ({
  path,
  path_key: path,
  class: cls,
})

describe('toScanResults — the class table (the PRJ-002 three groups)', () => {
  it('a "new" repository lands in the New group with its name derived from the path', () => {
    const results = toScanResults(completed([repo('/home/dev/src/notes-api', 'new')], []))
    expect(results.newRows).toEqual([{ path: '/home/dev/src/notes-api', name: 'notes-api' }])
    expect(results.knownRows).toEqual([])
    expect(results.skippedRows).toEqual([])
  })

  it('a "known" repository lands in Already added (PRJ-002: no checkbox — the group is the map)', () => {
    const results = toScanResults(completed([repo('/home/dev/src/EunomiaSync', 'known')], []))
    expect(results.newRows).toEqual([])
    expect(results.knownRows).toEqual([{ path: '/home/dev/src/EunomiaSync', name: 'EunomiaSync' }])
  })

  it('an "archived" repository lands in Skipped with reason "archived" (the wire doc: the restore offer)', () => {
    const results = toScanResults(completed([repo('/home/dev/attic/legacy-api', 'archived')], []))
    expect(results.skippedRows).toEqual([
      { path: '/home/dev/attic/legacy-api', reason: 'archived', osCode: null },
    ])
  })

  it('an "excluded" repository lands in Skipped with reason "inExclusions" (the wire doc: in project_exclusions with no project row)', () => {
    const results = toScanResults(completed([repo('/home/dev/scratch/old', 'excluded')], []))
    expect(results.skippedRows).toEqual([
      { path: '/home/dev/scratch/old', reason: 'inExclusions', osCode: null },
    ])
  })

  it('a class outside the closed vocabulary throws, class-only (rule 8, D-452)', () => {
    // The wire union is runtime-unvalidated: a drifted literal must
    // throw, and its text must not cross into the message. Anchored
    // form: the new sentence is a PREFIX of the old interpolating
    // message, so only ^…$ reds it.
    const bogus = 'bogus' as unknown as ScannedRepository['class']
    expect(() => toScanResults(completed([repo('/home/dev/src/x', bogus)], []))).toThrowError(
      /^scan answer carried an unknown repository class$/,
    )
  })
})

describe('toScanResults — the walker skips (the PRJ-002 reason list)', () => {
  it('the four skip reasons map onto the window vocabulary (the wording keys are catalog copy)', () => {
    const skipped: ScanSkipWire[] = [
      { path: '/r/node_modules', reason: 'excluded', os_code: null },
      { path: '/r/vendor/.git', reason: 'submodule_or_worktree', os_code: null },
      { path: '/r/locked', reason: 'access', os_code: 13 },
      { path: '/r/bad-utf8', reason: 'not_utf8', os_code: null },
    ]
    const results = toScanResults(completed([], skipped))
    // Sorted by path (reading 8): bad-utf8 < locked < node_modules < vendor.
    // The access row carries ITS OWN code (PRJ-007: "with the OS
    // code" — the hint quotes the row's code, never an assumed 13).
    expect(results.skippedRows).toEqual([
      { path: '/r/bad-utf8', reason: 'nonUtf8', osCode: null },
      { path: '/r/locked', reason: 'noAccess', osCode: 13 },
      { path: '/r/node_modules', reason: 'excluded', osCode: null },
      { path: '/r/vendor/.git', reason: 'submodule', osCode: null },
    ])
  })

  it('a non-13 access code travels to the view row (the denied folder may refuse with EPERM 1)', () => {
    const results = toScanResults(
      completed([], [{ path: '/r/locked', reason: 'access', os_code: 1 }]),
    )
    expect(results.skippedRows).toEqual([{ path: '/r/locked', reason: 'noAccess', osCode: 1 }])
  })

  it('the class-driven skipped rows carry no OS code (a class is not an OS event)', () => {
    const results = toScanResults(
      completed([repo('/r/archived-one', 'archived'), repo('/r/excluded-one', 'excluded')], []),
    )
    expect(results.skippedRows.map((row) => row.osCode)).toEqual([null, null])
  })

  it('class-driven and reason-driven skipped rows land in ONE group (PRJ-002: one Skipped list)', () => {
    const results = toScanResults(
      completed(
        [repo('/r/archived-one', 'archived')],
        [{ path: '/r/excluded-dir', reason: 'excluded', os_code: null }],
      ),
    )
    // Sorted by path: /r/archived-one < /r/excluded-dir.
    expect(results.skippedRows.map((row) => row.path)).toEqual([
      '/r/archived-one',
      '/r/excluded-dir',
    ])
  })
})

describe('toScanResults — display order (the wire docs delegate sorting to the UI)', () => {
  it('walk delivery order does not leak: each group sorts by path', () => {
    const results = toScanResults(
      completed(
        [
          repo('/r/zeta', 'new'),
          repo('/r/alpha', 'new'),
          repo('/r/mid', 'known'),
          repo('/r/beta', 'known'),
        ],
        [],
      ),
    )
    expect(results.newRows.map((row) => row.path)).toEqual(['/r/alpha', '/r/zeta'])
    expect(results.knownRows.map((row) => row.path)).toEqual(['/r/beta', '/r/mid'])
  })

  it('the input lists are not reordered in place (the fold owns its copies)', () => {
    const repositories = [repo('/r/zeta', 'new'), repo('/r/alpha', 'new')]
    toScanResults(completed(repositories, []))
    expect(repositories.map((row) => row.path)).toEqual(['/r/zeta', '/r/alpha'])
  })
})
