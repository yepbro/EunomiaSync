// The entity-name resolver's behavior (T-428, D-383 readings 1–2).
// The oracles are independent: the snapshot fixtures are built in the
// stores' own view-model shapes (the LibraryTreeRow union and the
// id/name pair — never the module's internal maps), and every
// expectation states the resolved STRING or null outright, never a
// derivation from the module under test. The no-fabrication leg is
// the card's own degradation ruling: anything the snapshot does not
// carry answers null — there is no placeholder, no "unknown"
// sentence, no id dressed as a name.
import { describe, expect, it } from 'vitest'
import { entityName, libraryNameMaps, NO_ENTITY_NAMES, projectNameMap } from './entity-name'
import type { LibraryTreeRow } from '../../stores/library/types'

const INSTRUCTION_ID = '01997a5e-7c30-7cce-9462-1a5e1a5e1a5e'
const HEADING_ID = '01997a5e-7c30-7cce-9462-2b6f2b6f2b6f'
const VARIANT_ID = '01997a5e-7c30-7cce-9462-3c7a3c7a3c7a'
const PROJECT_ID = '01997a5e-7c30-7cce-9462-4d8b4d8b4d8b'

/** A served-tree snapshot in the store's own shapes: one heading,
 * one active instruction, one hidden instruction (a hidden row keeps
 * its title — the journal names rows the D-14 toggle filters), two
 * variants on the active instruction. */
function treeSnapshot(): readonly LibraryTreeRow[] {
  return [
    {
      kind: 'heading',
      id: HEADING_ID,
      title: 'General',
      level: 2,
      levelSkipped: false,
      fromLevel: null,
    },
    {
      kind: 'instruction',
      id: INSTRUCTION_ID,
      title: 'Setup routine',
      state: 'active',
      createdAt: '2026-11-28T10:00:00.000Z',
      updatedAt: '2026-11-28T10:00:00.000Z',
      variantCount: 2,
      variants: [
        { id: VARIANT_ID, name: 'Main', isMain: true, isEmpty: false },
        {
          id: '01997a5e-7c30-7cce-9462-5e9c5e9c5e9c',
          name: 'Extended',
          isMain: false,
          isEmpty: true,
        },
      ],
      labels: [],
    },
    {
      kind: 'instruction',
      id: '01997a5e-7c30-7cce-9462-6fad6fad6fad',
      title: 'Archived checklist',
      state: 'hidden',
      createdAt: '2026-11-28T10:00:00.000Z',
      updatedAt: '2026-11-28T10:00:00.000Z',
      variantCount: 0,
      variants: [],
      labels: [],
    },
  ]
}

const FULL = {
  ...libraryNameMaps(treeSnapshot()),
  projects: projectNameMap([
    { id: PROJECT_ID, name: 'Alpha' },
    { id: '01997a5e-7c30-7cce-9462-7fae7fae7fae', name: 'Beta' },
  ]),
}

describe('entityName — the four resolvable kinds resolve from the snapshot', () => {
  it('an instruction resolves its title', () => {
    expect(entityName(FULL, 'instruction', INSTRUCTION_ID)).toBe('Setup routine')
  })

  it('a heading resolves its title', () => {
    expect(entityName(FULL, 'heading', HEADING_ID)).toBe('General')
  })

  it('a variant resolves its name', () => {
    expect(entityName(FULL, 'variant', VARIANT_ID)).toBe('Main')
  })

  it('a project resolves its name', () => {
    expect(entityName(FULL, 'project', PROJECT_ID)).toBe('Alpha')
  })

  it('a HIDDEN instruction resolves its title too (the journal outlives the D-14 filter)', () => {
    expect(entityName(FULL, 'instruction', '01997a5e-7c30-7cce-9462-6fad6fad6fad')).toBe(
      'Archived checklist',
    )
  })
})

describe('entityName — the degradation answers null, never a fabricated name', () => {
  it.each([
    ['assignment', 'a-1'],
    ['exclusion', 'row-1'],
    ['sync_run', 'run-1'],
    ['backup', 'b-1'],
    ['setting', 'sync.skip_identical'],
    ['future_kind', 'x-1'],
  ])('the unresolvable kind %s answers null whatever the id', (kind, id) => {
    // The journal's other entity vocabulary (EntityType::as_str's
    // members the stores do not name) has no map — null, the caller
    // degrades (D-383 reading 2).
    expect(entityName(FULL, kind, id)).toBeNull()
  })

  it('a known kind with an id the snapshot does not carry answers null', () => {
    // The deleted-entity case: the journal references a row the
    // stores no longer hold.
    expect(entityName(FULL, 'instruction', 'deleted-uuid')).toBeNull()
    expect(entityName(FULL, 'variant', 'deleted-uuid')).toBeNull()
    expect(entityName(FULL, 'project', 'deleted-uuid')).toBeNull()
    expect(entityName(FULL, 'heading', 'deleted-uuid')).toBeNull()
  })

  it('an EMPTY snapshot answers null for every kind (the unloaded store)', () => {
    for (const kind of ['instruction', 'heading', 'variant', 'project']) {
      expect(entityName(NO_ENTITY_NAMES, kind, INSTRUCTION_ID)).toBeNull()
    }
  })
})

describe('the snapshot builders — pure over the stores’ view-models', () => {
  it('libraryNameMaps keys titles and variant names by id', () => {
    const maps = libraryNameMaps(treeSnapshot())
    expect(maps.instructions.get(INSTRUCTION_ID)).toBe('Setup routine')
    expect(maps.headings.get(HEADING_ID)).toBe('General')
    expect(maps.variants.get(VARIANT_ID)).toBe('Main')
    expect(maps.variants.get('01997a5e-7c30-7cce-9462-5e9c5e9c5e9c')).toBe('Extended')
    // The identity rule: a heading's id never keys the instructions
    // map (round-1 P3-4: the id-membership half is the load-bearing
    // assertion — the values half alone cannot fail).
    expect(maps.instructions.has(HEADING_ID)).toBe(false)
    expect(maps.headings.has(INSTRUCTION_ID)).toBe(false)
  })

  it('projectNameMap keys the id→name pairs by id', () => {
    const map = projectNameMap([
      { id: PROJECT_ID, name: 'Alpha' },
      { id: PROJECT_ID, name: 'Alpha-duplicate-keeps-last' },
    ])
    expect(map.get(PROJECT_ID)).toBe('Alpha-duplicate-keeps-last')
  })
})
