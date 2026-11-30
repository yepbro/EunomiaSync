// The column drag mechanics' unit battery (T-179, D-366 readings 4–6).
// The module is DOM-event glue; its DECISIONS are the load-bearing
// facts and each is pinned here: the private-MIME guard (a foreign
// drag never arms a drop), the self-hover refusal, the button-start
// cancel (the icon buttons keep their gestures), the side computation
// (the pointer's half), and the class bookkeeping (paint, swap, leave,
// cleanup — a cancelled drag leaves nothing painted). The component
// battery (ProjectColumnHeader.spec) drives the same arms end-to-end
// over the REAL mock IPC; this file pins the mechanics between the
// events. Fakes state their own shapes (no happy-dom DragEvent —
// the module reads only the fields the fakes carry).

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  beginColumnDrag,
  COLUMN_DRAG_TYPE,
  draggedColumnId,
  endColumnDrag,
  hoverColumnDrop,
  leaveColumnHover,
  noteColumnPress,
  takeColumnDrop,
} from './column-drag'

/** A dataTransfer fake carrying exactly what the module reads. */
const fakeTransfer = (types: readonly string[] = [COLUMN_DRAG_TYPE]) => {
  const payload = new Map<string, string>()
  return {
    types: [...types],
    effectAllowed: 'all',
    dropEffect: 'none',
    setData: (type: string, value: string) => {
      payload.set(type, value)
    },
    getData: (type: string) => payload.get(type) ?? '',
  }
}

type FakeOpts = {
  readonly clientX?: number
  readonly relatedTarget?: Node | null
}

const fakeEvent = (
  el: Element | null,
  transfer: ReturnType<typeof fakeTransfer> | undefined,
  opts: FakeOpts = {},
): DragEvent => {
  const rect = (el as HTMLElement | null)?.getBoundingClientRect()
  return {
    dataTransfer: transfer,
    target: el,
    currentTarget: el,
    relatedTarget: opts.relatedTarget ?? null,
    clientX: opts.clientX ?? (rect ? rect.left + rect.width / 2 + 1 : 1),
    preventDefault: vi.fn(),
  } as unknown as DragEvent
}

const header = (rect: { left: number; width: number }): HTMLElement => {
  const el = document.createElement('div')
  el.getBoundingClientRect = () =>
    ({
      left: rect.left,
      width: rect.width,
      top: 0,
      height: 40,
      right: rect.left + rect.width,
      bottom: 40,
      x: rect.left,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect
  document.body.appendChild(el)
  return el
}

/** Ends any drag a test began — the module is a singleton and must not
 *  leak a dragging id into the next test. */
afterEach(() => {
  if (draggedColumnId() !== null) endColumnDrag(fakeEvent(null, undefined))
})

describe('beginColumnDrag (the dragstart arm)', () => {
  it('a drag whose PRESS started inside a BUTTON is cancelled — the press stash, the real event shape (the round-1 P1)', () => {
    // The REAL browser shape: dragstart's target is the drag SOURCE
    // (the draggable ancestor), never the pressed button — the origin
    // is only observable at pointerdown time. The pin drives exactly
    // that: pointerdown on the button, then dragstart on the header.
    const el = header({ left: 0, width: 150 })
    const button = document.createElement('button')
    el.appendChild(button)
    noteColumnPress({ target: button } as unknown as PointerEvent)
    const transfer = fakeTransfer()
    const event = fakeEvent(el, transfer)
    beginColumnDrag(event, 'p1')
    expect(event.preventDefault).toHaveBeenCalled()
    expect(transfer.getData(COLUMN_DRAG_TYPE)).toBe('')
    expect(draggedColumnId()).toBeNull()
    expect(el.classList.contains('drag-source')).toBe(false)
    // The cancelled arm consumed the stash — the NEXT press decides
    // again (a stale button fact cannot cancel a later plain drag).
    beginColumnDrag(fakeEvent(el, fakeTransfer()), 'p1')
    expect(draggedColumnId()).toBe('p1')
    endColumnDrag(fakeEvent(el, undefined))
  })

  it('a plain drag arms the payload, the move effect and the source class', () => {
    const el = header({ left: 0, width: 150 })
    // The press fact for this drag: the pointerdown landed on the
    // header itself, not on a button (the component routes its own
    // pointerdown here; the module pin states the pair).
    noteColumnPress({ target: el } as unknown as PointerEvent)
    const transfer = fakeTransfer()
    beginColumnDrag(fakeEvent(el, transfer), 'p1')
    expect(transfer.getData(COLUMN_DRAG_TYPE)).toBe('p1')
    expect(transfer.effectAllowed).toBe('move')
    expect(draggedColumnId()).toBe('p1')
    expect(el.classList.contains('drag-source')).toBe(true)
    endColumnDrag(fakeEvent(el, undefined))
    expect(el.classList.contains('drag-source')).toBe(false)
    expect(draggedColumnId()).toBeNull()
  })

  it('a press on a non-button CHILD does not cancel — the closest walk stops at the header itself', () => {
    const el = header({ left: 0, width: 150 })
    const label = document.createElement('span')
    el.appendChild(label)
    noteColumnPress({ target: label } as unknown as PointerEvent)
    beginColumnDrag(fakeEvent(el, fakeTransfer()), 'p1')
    expect(draggedColumnId()).toBe('p1')
    endColumnDrag(fakeEvent(el, undefined))
  })
})

describe('hoverColumnDrop (the dragover arm)', () => {
  it('a foreign drag (the private type absent) is refused — no preventDefault, no paint', () => {
    const el = header({ left: 0, width: 150 })
    const event = fakeEvent(el, fakeTransfer(['text/plain']))
    expect(hoverColumnDrop(event, 'p2')).toBe(false)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(el.classList.contains('drop-before')).toBe(false)
    expect(el.classList.contains('drop-after')).toBe(false)
  })

  it('the source hovering itself refuses the drop — the no-drop arm', () => {
    const el = header({ left: 0, width: 150 })
    beginColumnDrag(fakeEvent(el, fakeTransfer()), 'p1')
    const event = fakeEvent(el, fakeTransfer())
    expect(hoverColumnDrop(event, 'p1')).toBe(false)
    expect(event.preventDefault).not.toHaveBeenCalled()
    endColumnDrag(fakeEvent(el, undefined))
  })

  it('an accepted hover arms the drop and paints the side the pointer half names', () => {
    const el = header({ left: 0, width: 150 })
    beginColumnDrag(fakeEvent(el, fakeTransfer()), 'p1')
    const leftHalf = fakeEvent(el, fakeTransfer(), { clientX: 40 })
    expect(hoverColumnDrop(leftHalf, 'p2')).toBe(true)
    expect(leftHalf.preventDefault).toHaveBeenCalled()
    expect((leftHalf.dataTransfer as unknown as { dropEffect: string }).dropEffect).toBe('move')
    expect(el.classList.contains('drop-before')).toBe(true)
    expect(el.classList.contains('drop-after')).toBe(false)
    // The side flips on the same target — the classes swap, never stack.
    const rightHalf = fakeEvent(el, fakeTransfer(), { clientX: 120 })
    expect(hoverColumnDrop(rightHalf, 'p2')).toBe(true)
    expect(el.classList.contains('drop-after')).toBe(true)
    expect(el.classList.contains('drop-before')).toBe(false)
    endColumnDrag(fakeEvent(el, undefined))
    expect(el.classList.contains('drop-after')).toBe(false)
  })

  it('hovering another target moves the paint — the previous target un-paints', () => {
    const first = header({ left: 0, width: 150 })
    const second = header({ left: 150, width: 150 })
    beginColumnDrag(fakeEvent(first, fakeTransfer()), 'p1')
    expect(hoverColumnDrop(fakeEvent(first, fakeTransfer(), { clientX: 40 }), 'p2')).toBe(true)
    expect(first.classList.contains('drop-before')).toBe(true)
    expect(hoverColumnDrop(fakeEvent(second, fakeTransfer(), { clientX: 160 }), 'p3')).toBe(true)
    expect(first.classList.contains('drop-before')).toBe(false)
    expect(second.classList.contains('drop-before')).toBe(true)
    endColumnDrag(fakeEvent(first, undefined))
    expect(second.classList.contains('drop-before')).toBe(false)
  })
})

describe('leaveColumnHover (the dragleave arm)', () => {
  it('a leave onto a DESCENDANT keeps the paint (the bubbling child boundary)', () => {
    const el = header({ left: 0, width: 150 })
    const child = document.createElement('span')
    el.appendChild(child)
    beginColumnDrag(fakeEvent(el, fakeTransfer()), 'p1')
    hoverColumnDrop(fakeEvent(el, fakeTransfer(), { clientX: 40 }), 'p2')
    expect(el.classList.contains('drop-before')).toBe(true)
    leaveColumnHover(fakeEvent(el, undefined, { relatedTarget: child }))
    expect(el.classList.contains('drop-before')).toBe(true)
    endColumnDrag(fakeEvent(el, undefined))
  })

  it('a leave outside the element un-paints', () => {
    const el = header({ left: 0, width: 150 })
    beginColumnDrag(fakeEvent(el, fakeTransfer()), 'p1')
    hoverColumnDrop(fakeEvent(el, fakeTransfer(), { clientX: 40 }), 'p2')
    leaveColumnHover(fakeEvent(el, undefined, { relatedTarget: null }))
    expect(el.classList.contains('drop-before')).toBe(false)
    expect(el.classList.contains('drop-after')).toBe(false)
    endColumnDrag(fakeEvent(el, undefined))
  })
})

describe('takeColumnDrop (the drop arm)', () => {
  it('returns the dragged id and the side AT THE DROP MOMENT — the drop wins over the last hover', () => {
    const el = header({ left: 0, width: 150 })
    beginColumnDrag(fakeEvent(el, fakeTransfer()), 'p1')
    hoverColumnDrop(fakeEvent(el, fakeTransfer(), { clientX: 40 }), 'p2')
    const transfer = fakeTransfer()
    transfer.setData(COLUMN_DRAG_TYPE, 'p1')
    const drop = takeColumnDrop(fakeEvent(el, transfer, { clientX: 120 }))
    expect(drop).toEqual({ id: 'p1', side: 'after' })
    expect(el.classList.contains('drop-before')).toBe(false)
    endColumnDrag(fakeEvent(el, undefined))
  })

  it('a drop without our payload answers null — the browser default stays intact for foreign drags', () => {
    const el = header({ left: 0, width: 150 })
    expect(takeColumnDrop(fakeEvent(el, fakeTransfer(['text/plain'])))).toBeNull()
  })
})
