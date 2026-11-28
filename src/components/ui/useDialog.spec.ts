import { describe, expect, it } from 'vitest'
import { useDialog } from './useDialog'

// The per-dialog contract (T-149 point 1): show/hide drive the one
// object's open flag; show() carries the payload and resets the
// previous result; hide() records the typed result and keeps it (and
// the payload) readable after the close — a local owner inspects the
// result without a promise. The oracles are the contract's own
// statements, not the implementation's internals.

describe('useDialog', () => {
  it('starts closed with no payload and no result', () => {
    const dialog = useDialog<string, 'confirm' | 'close'>()
    expect(dialog.open).toBe(false)
    expect(dialog.payload).toBeNull()
    expect(dialog.result).toBeNull()
  })

  it('show() opens with the payload and resets a previous result', () => {
    const dialog = useDialog<string, 'confirm' | 'close'>()
    dialog.show('first')
    expect(dialog.open).toBe(true)
    expect(dialog.payload).toBe('first')
    dialog.hide('confirm')
    dialog.show('second')
    expect(dialog.open).toBe(true)
    expect(dialog.payload).toBe('second')
    expect(dialog.result).toBeNull()
  })

  it('hide() closes with the typed result and keeps it readable', () => {
    const dialog = useDialog<string, 'confirm' | 'close'>()
    dialog.show('data')
    dialog.hide('confirm')
    expect(dialog.open).toBe(false)
    expect(dialog.result).toBe('confirm')
    expect(dialog.payload).toBe('data')
  })

  it('reads are reactive: a watcher sees the open flips', async () => {
    const { watch, nextTick } = await import('vue')
    const dialog = useDialog<void, 'close'>()
    const flips: boolean[] = []
    watch(
      () => dialog.open,
      (isOpen) => flips.push(isOpen),
    )
    dialog.show()
    await nextTick()
    expect(flips).toEqual([true])
  })

  it('a void payload opens without arguments', () => {
    const dialog = useDialog<void, 'close'>()
    dialog.show()
    expect(dialog.open).toBe(true)
    // The void payload is "no data": undefined or null both mean empty.
    expect(dialog.payload == null).toBe(true)
  })
})
