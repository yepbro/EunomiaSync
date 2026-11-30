// The column-order derivation's table battery (T-179, D-366 reading 2).
// The oracles are the spec's own sentences (PRJ-019/020: the order
// changes by drag and by the menu pair) and the wire's complete-set
// contract (src/bindings.ts:800-810): the answer is always the FULL
// list, the ±1 step and the placement agree on adjacent columns, and
// every no-op arm — the boundaries, a self-drop, an unknown id —
// answers null so the caller sends nothing. The falsifiability rule:
// each arm pins a distinct fact; corrupting the slot arithmetic or
// any guard reddens its named pins (the mutation battery's M-runs).

import { describe, expect, it } from 'vitest'
import { reorderedActiveIds } from './reorder'

describe('reorderedActiveIds (the derivation, D-366 reading 2)', () => {
  it('move left takes the previous slot — a swap with the left neighbor', () => {
    expect(
      reorderedActiveIds(['a', 'b', 'c'], 'b', { kind: 'direction', direction: 'left' }),
    ).toEqual(['b', 'a', 'c'])
    expect(
      reorderedActiveIds(['a', 'b', 'c'], 'c', { kind: 'direction', direction: 'left' }),
    ).toEqual(['a', 'c', 'b'])
  })

  it('move right takes the next slot — a swap with the right neighbor', () => {
    expect(
      reorderedActiveIds(['a', 'b', 'c'], 'a', { kind: 'direction', direction: 'right' }),
    ).toEqual(['b', 'a', 'c'])
    expect(
      reorderedActiveIds(['a', 'b', 'c'], 'b', { kind: 'direction', direction: 'right' }),
    ).toEqual(['a', 'c', 'b'])
  })

  it('the boundaries are no-ops: the first column left, the last right (3 columns — the guard is the only null path; the round-1 P3-1)', () => {
    // A 2-column list would mask the guard behind the identity arm
    // (the boundary step composes the current order either way); at
    // 3 columns the corrupted guard composes a DIFFERENT list, so
    // only the real guard answers null.
    expect(
      reorderedActiveIds(['a', 'b', 'c'], 'a', { kind: 'direction', direction: 'left' }),
    ).toBeNull()
    expect(
      reorderedActiveIds(['a', 'b', 'c'], 'c', { kind: 'direction', direction: 'right' }),
    ).toBeNull()
  })

  it('a single-column list refuses both directions', () => {
    expect(reorderedActiveIds(['a'], 'a', { kind: 'direction', direction: 'left' })).toBeNull()
    expect(reorderedActiveIds(['a'], 'a', { kind: 'direction', direction: 'right' })).toBeNull()
  })

  it('a placement before the target from the left: [A,B,C,D], A before C → [B,A,C,D]', () => {
    expect(
      reorderedActiveIds(['a', 'b', 'c', 'd'], 'a', {
        kind: 'to',
        targetProjectId: 'c',
        side: 'before',
      }),
    ).toEqual(['b', 'a', 'c', 'd'])
  })

  it('a placement after the target: A after C → [B,C,A,D] — the dragged id lands in the next gap', () => {
    expect(
      reorderedActiveIds(['a', 'b', 'c', 'd'], 'a', {
        kind: 'to',
        targetProjectId: 'c',
        side: 'after',
      }),
    ).toEqual(['b', 'c', 'a', 'd'])
  })

  it('a placement from the right keeps the target slot: D before A → [D,A,B,C]; D after A → [A,D,B,C]', () => {
    expect(
      reorderedActiveIds(['a', 'b', 'c', 'd'], 'd', {
        kind: 'to',
        targetProjectId: 'a',
        side: 'before',
      }),
    ).toEqual(['d', 'a', 'b', 'c'])
    expect(
      reorderedActiveIds(['a', 'b', 'c', 'd'], 'd', {
        kind: 'to',
        targetProjectId: 'a',
        side: 'after',
      }),
    ).toEqual(['a', 'd', 'b', 'c'])
  })

  it('a ±1 placement equals the matching step — the surfaces agree on neighbors (both sides)', () => {
    expect(
      reorderedActiveIds(['a', 'b', 'c'], 'a', {
        kind: 'to',
        targetProjectId: 'b',
        side: 'after',
      }),
    ).toEqual(reorderedActiveIds(['a', 'b', 'c'], 'a', { kind: 'direction', direction: 'right' }))
    expect(
      reorderedActiveIds(['a', 'b', 'c'], 'c', {
        kind: 'to',
        targetProjectId: 'b',
        side: 'before',
      }),
    ).toEqual(reorderedActiveIds(['a', 'b', 'c'], 'c', { kind: 'direction', direction: 'left' }))
  })

  it('a placement naming the CURRENT order is a no-op — the immediate-right-neighbor "before" drop', () => {
    expect(
      reorderedActiveIds(['a', 'b', 'c'], 'b', {
        kind: 'to',
        targetProjectId: 'c',
        side: 'before',
      }),
    ).toBeNull()
    expect(
      reorderedActiveIds(['a', 'b', 'c'], 'b', { kind: 'to', targetProjectId: 'a', side: 'after' }),
    ).toBeNull()
  })

  it('a placement across the whole list re-roots the dragged id, the rest keep their relative order', () => {
    expect(
      reorderedActiveIds(['a', 'b', 'c', 'd', 'e'], 'e', {
        kind: 'to',
        targetProjectId: 'b',
        side: 'before',
      }),
    ).toEqual(['a', 'e', 'b', 'c', 'd'])
    expect(
      reorderedActiveIds(['a', 'b', 'c', 'd', 'e'], 'a', {
        kind: 'to',
        targetProjectId: 'd',
        side: 'before',
      }),
    ).toEqual(['b', 'c', 'a', 'd', 'e'])
  })

  it('a self-placement is a no-op (both sides)', () => {
    expect(
      reorderedActiveIds(['a', 'b'], 'a', { kind: 'to', targetProjectId: 'a', side: 'before' }),
    ).toBeNull()
    expect(
      reorderedActiveIds(['a', 'b'], 'a', { kind: 'to', targetProjectId: 'a', side: 'after' }),
    ).toBeNull()
  })

  it('an unknown dragged id and an unknown target are no-ops — a stale screen sends nothing', () => {
    expect(
      reorderedActiveIds(['a', 'b'], 'gone', { kind: 'direction', direction: 'left' }),
    ).toBeNull()
    expect(
      reorderedActiveIds(['a', 'b'], 'a', { kind: 'to', targetProjectId: 'gone', side: 'before' }),
    ).toBeNull()
  })

  it('the input list is never mutated', () => {
    const order = ['a', 'b', 'c']
    reorderedActiveIds(order, 'a', { kind: 'to', targetProjectId: 'c', side: 'before' })
    expect(order).toEqual(['a', 'b', 'c'])
  })

  it('the answer is always the complete list — same length, same ids (the wire contract)', () => {
    const answer = reorderedActiveIds(['a', 'b', 'c', 'd'], 'b', {
      kind: 'to',
      targetProjectId: 'd',
      side: 'before',
    })
    expect(answer).toHaveLength(4)
    expect([...(answer as readonly string[])].sort()).toEqual(['a', 'b', 'c', 'd'])
  })
})
