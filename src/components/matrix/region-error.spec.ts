// The region fact resolver's table (T-434, D-439): every precedence
// arm and the honest nulls. Pure function — the oracle is D-439
// reading 7's chain (write → library read → projects read) and the
// loadError posture (a failed read whose rejection was no envelope
// presents nothing — a wiring bug is not a presentable error).
import { describe, expect, it } from 'vitest'
import { mockAppError } from '../../ipc/mock/errors'
import { resolveMatrixRegionError } from './region-error'

const write = mockAppError('E_VALIDATION', 'errors.validation')
const libLock = mockAppError('E_DB_LOCKED', 'errors.db_locked')
const projFull = mockAppError('E_DISK_FULL', 'errors.disk_full')

const facts = (overrides: Partial<Parameters<typeof resolveMatrixRegionError>[0]> = {}) => ({
  writeError: null,
  libraryLoadFailed: false,
  libraryLoadError: null,
  projectsLoadFailed: false,
  projectsLoadError: null,
  ...overrides,
})

describe('resolveMatrixRegionError (D-439 reading 7)', () => {
  it('no fact stands — null at rest', () => {
    expect(resolveMatrixRegionError(facts())).toBeNull()
  })

  it('the recorded write refusal renders with its context key', () => {
    expect(resolveMatrixRegionError(facts({ writeError: write }))).toEqual({
      error: write,
      contextKey: 'matrix.region.writeContext',
    })
  })

  it('the library read renders with its context key', () => {
    expect(
      resolveMatrixRegionError(facts({ libraryLoadFailed: true, libraryLoadError: libLock })),
    ).toEqual({ error: libLock, contextKey: 'matrix.region.libraryLoadContext' })
  })

  it('the projects read renders with its context key', () => {
    expect(
      resolveMatrixRegionError(facts({ projectsLoadFailed: true, projectsLoadError: projFull })),
    ).toEqual({ error: projFull, contextKey: 'matrix.region.projectsLoadContext' })
  })

  it('a failed read whose rejection was no envelope presents nothing (the wiring-bug arm)', () => {
    expect(
      resolveMatrixRegionError(facts({ libraryLoadFailed: true, libraryLoadError: null })),
    ).toBeNull()
    expect(
      resolveMatrixRegionError(facts({ projectsLoadFailed: true, projectsLoadError: null })),
    ).toBeNull()
  })

  it('the write outranks a standing read', () => {
    const outcome = resolveMatrixRegionError(
      facts({
        writeError: write,
        libraryLoadFailed: true,
        libraryLoadError: libLock,
        projectsLoadFailed: true,
        projectsLoadError: projFull,
      }),
    )
    expect(outcome?.error).toBe(write)
    expect(outcome?.contextKey).toBe('matrix.region.writeContext')
  })

  it('the library read outranks the projects read', () => {
    const outcome = resolveMatrixRegionError(
      facts({
        libraryLoadFailed: true,
        libraryLoadError: libLock,
        projectsLoadFailed: true,
        projectsLoadError: projFull,
      }),
    )
    expect(outcome?.error).toBe(libLock)
    expect(outcome?.contextKey).toBe('matrix.region.libraryLoadContext')
  })
})
