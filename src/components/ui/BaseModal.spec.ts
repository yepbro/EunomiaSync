import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import BaseModal, { useAnyDialogOpen } from './BaseModal.vue'
import { i18n } from '../../i18n'
import type { AppErrorWire } from '../../ipc'

// The modal's close contract (review H1, UI-003): the dialog's `close`
// event is where the form's result is readable — a <form method="dialog">
// submit writes the submitting button's value into returnValue, and
// returnValue persists between openings until reset (both facts
// verified in Chromium only). happy-dom does not implement dialog form
// submission, so these tests play the UA: they copy the markup's own
// button value into returnValue and dispatch `close` — the pinned
// contract is BaseModal's handling of the event. Esc is the component's
// OWN flow (the Escape keydown preventDefaulted, the guard consulted
// through a synthesized cancelable `cancel` event) — dispatched here as
// real keydown events, so the pinned behavior is what a user's key
// produces. The focus trap (T-149's acceptance: focus never leaves the
// open dialog; Esc closes) is likewise driven through key events and
// focus() — the observable state is document.activeElement.

const Form = {
  template: '<form method="dialog"><button class="save" value="save">Save</button></form>',
}

// Each test's modal, unmounted in afterEach — a failed assertion must
// not leak an open dialog into the next test's document.
const mounted: VueWrapper[] = []
const mountModal = (props: Record<string, unknown> = {}): VueWrapper => {
  // The model is wired by hand: `onUpdate:open` writes back into the
  // prop, exactly what a parent's v-model:open does. The holder breaks
  // the mount-order cycle (the handler fires only after mount).
  const holder: { wrapper: VueWrapper | null } = { wrapper: null }
  const wrapper = mount(BaseModal, {
    props: {
      open: true,
      'onUpdate:open': (value: boolean) => holder.wrapper?.setProps({ open: value }),
      ...props,
    },
    slots: { default: Form },
  })
  holder.wrapper = wrapper
  mounted.push(wrapper)
  return wrapper
}

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

/** Chromium's submit-close, replayed for happy-dom (see the header):
 * the UA writes the submitting button's value into returnValue, closes
 * the dialog (no cancel event on this path) and fires `close`. */
async function submitLikeChromium(wrapper: VueWrapper, selector: string): Promise<void> {
  const dialog = wrapper.find('dialog').element as HTMLDialogElement
  const button = wrapper.find(selector).element as HTMLButtonElement
  dialog.returnValue = button.value
  dialog.open = false
  dialog.dispatchEvent(new Event('close'))
  await nextTick()
}

describe('BaseModal close contract', () => {
  it('a method="dialog" submit of value="save" emits close with "save" and sets the model false', async () => {
    const wrapper = mountModal()
    await submitLikeChromium(wrapper, '.save')
    expect(wrapper.emitted('close')).toEqual([['save']])
    expect(wrapper.emitted('update:open')).toEqual([[false]])
  })

  it('the result resets between openings: save once, reopen, close plainly → ""', async () => {
    const wrapper = mountModal()
    await submitLikeChromium(wrapper, '.save')
    expect(wrapper.emitted('close')).toEqual([['save']])
    await wrapper.setProps({ open: true })
    const dialog = wrapper.find('dialog').element as HTMLDialogElement
    expect(dialog.open).toBe(true)
    expect(dialog.returnValue).toBe('')
    dialog.close()
    await nextTick()
    expect(wrapper.emitted('close')).toEqual([['save'], ['']])
  })

  it('beforeClose returning false prevents the Esc cancel and keeps the dialog open', async () => {
    const wrapper = mountModal({ beforeClose: () => false })
    const dialog = wrapper.find('dialog').element as HTMLDialogElement
    const cancel = new Event('cancel', { cancelable: true })
    dialog.dispatchEvent(cancel)
    await nextTick()
    expect(cancel.defaultPrevented).toBe(true)
    expect(dialog.open).toBe(true)
    expect(wrapper.emitted('update:open')).toBeUndefined()
  })

  it('beforeClose returning true does not prevent the cancel', async () => {
    const wrapper = mountModal({ beforeClose: () => true })
    const dialog = wrapper.find('dialog').element as HTMLDialogElement
    const cancel = new Event('cancel', { cancelable: true })
    dialog.dispatchEvent(cancel)
    await nextTick()
    expect(cancel.defaultPrevented).toBe(false)
  })

  it('a promise verdict resolving false: prevented while pending, stays open', async () => {
    let resolve!: (allowed: boolean) => void
    const verdict = new Promise<boolean>((r) => {
      resolve = r
    })
    const wrapper = mountModal({ beforeClose: () => verdict })
    const dialog = wrapper.find('dialog').element as HTMLDialogElement
    const cancel = new Event('cancel', { cancelable: true })
    dialog.dispatchEvent(cancel)
    // The close is held synchronously (an async preventDefault would be
    // too late): prevented while the promise is pending, open after it
    // resolves false, and no close ever fires.
    expect(cancel.defaultPrevented).toBe(true)
    expect(dialog.open).toBe(true)
    resolve(false)
    await verdict
    await nextTick()
    expect(dialog.open).toBe(true)
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('a promise verdict resolving true: prevented while pending, then closed', async () => {
    let resolve!: (allowed: boolean) => void
    const verdict = new Promise<boolean>((r) => {
      resolve = r
    })
    const wrapper = mountModal({ beforeClose: () => verdict })
    const dialog = wrapper.find('dialog').element as HTMLDialogElement
    const cancel = new Event('cancel', { cancelable: true })
    dialog.dispatchEvent(cancel)
    expect(cancel.defaultPrevented).toBe(true)
    expect(dialog.open).toBe(true)
    resolve(true)
    await verdict
    await nextTick()
    // The component closes the dialog itself once the verdict allows it.
    expect(dialog.open).toBe(false)
    expect(wrapper.emitted('close')).toEqual([['']])
  })
})

// --- T-149's acceptance: the focus trap and the owned Esc ------------------

/** A modal with three focusable controls (first/last for the wrap pins). */
const TrapForm = {
  template:
    '<form method="dialog"><h2 id="trap-title">Trap</h2><input id="trap-input" /><button id="trap-mid" type="button">mid</button><button id="trap-last" value="save">save</button></form>',
}

const trapped: VueWrapper[] = []
const mountTrap = (props: Record<string, unknown> = {}): VueWrapper => {
  const holder: { wrapper: VueWrapper | null } = { wrapper: null }
  const wrapper = mount(BaseModal, {
    props: {
      open: true,
      'onUpdate:open': (value: boolean) => holder.wrapper?.setProps({ open: value }),
      ...props,
    },
    slots: { default: TrapForm },
    attachTo: document.body,
  })
  holder.wrapper = wrapper
  trapped.push(wrapper)
  return wrapper
}

/** A real keyboard event on the currently focused element (it bubbles
 * to the dialog, where BaseModal listens). */
const pressKey = (key: string, shift = false): void => {
  const target = document.activeElement ?? document.body
  target.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey: shift, bubbles: true }))
}

describe('BaseModal focus trap (T-149 acceptance)', () => {
  afterEach(() => {
    for (const wrapper of trapped.splice(0)) wrapper.unmount()
  })

  it('opening moves focus to the first focusable element inside the dialog', () => {
    mountTrap()
    expect(document.activeElement?.id).toBe('trap-input')
  })

  it('Tab from the last focusable wraps back to the first — focus never leaves', () => {
    const wrapper = mountTrap()
    const dialog = wrapper.find('dialog').element as HTMLDialogElement
    ;(dialog.querySelector('#trap-last') as HTMLElement).focus()
    pressKey('Tab')
    expect(document.activeElement?.id).toBe('trap-input')
    expect(dialog.contains(document.activeElement)).toBe(true)
  })

  it('Shift+Tab from the first focusable wraps to the last', () => {
    const wrapper = mountTrap()
    const dialog = wrapper.find('dialog').element as HTMLDialogElement
    ;(dialog.querySelector('#trap-input') as HTMLElement).focus()
    pressKey('Tab', true)
    expect(document.activeElement?.id).toBe('trap-last')
  })

  it('focus that escaped (or never entered) is pulled back inside', () => {
    const wrapper = mountTrap()
    const dialog = wrapper.find('dialog').element as HTMLDialogElement
    const outside = document.createElement('button')
    document.body.appendChild(outside)
    outside.focus()
    pressKey('Tab')
    expect(dialog.contains(document.activeElement)).toBe(true)
    outside.remove()
  })

  it('closing returns focus to the element focused before the open', async () => {
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()
    expect(document.activeElement).toBe(opener)

    const wrapper = mountTrap()
    expect(document.activeElement?.id).toBe('trap-input')
    const dialog = wrapper.find('dialog').element as HTMLDialogElement
    dialog.close()
    await nextTick()
    expect(document.activeElement).toBe(opener)
    opener.remove()
  })

  it('an unmount that tears an open dialog down restores the opener too', () => {
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()

    const wrapper = mountTrap()
    expect(document.activeElement?.id).toBe('trap-input')
    wrapper.unmount()
    // `trapped` was populated; unmount here AND below (afterEach is a
    // no-op on an already-unmounted wrapper).
    expect(document.activeElement).toBe(opener)
    opener.remove()
  })
})

describe('BaseModal owned Esc (T-149 acceptance)', () => {
  afterEach(() => {
    for (const wrapper of trapped.splice(0)) wrapper.unmount()
  })

  it('Esc closes the dialog and emits close with "" ', async () => {
    const wrapper = mountTrap()
    const dialog = wrapper.find('dialog').element as HTMLDialogElement
    pressKey('Escape')
    await nextTick()
    expect(dialog.open).toBe(false)
    expect(wrapper.emitted('close')).toEqual([['']])
    expect(wrapper.emitted('update:open')).toEqual([[false]])
  })

  it('Esc with beforeClose=false stays open (the guard decides)', async () => {
    const wrapper = mountTrap({ beforeClose: () => false })
    const dialog = wrapper.find('dialog').element as HTMLDialogElement
    pressKey('Escape')
    await nextTick()
    expect(dialog.open).toBe(true)
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('Esc fires exactly ONE cancel event (requestClose owns the flow)', async () => {
    let cancels = 0
    const wrapper = mountTrap()
    const dialog = wrapper.find('dialog').element as HTMLDialogElement
    dialog.addEventListener('cancel', () => {
      cancels += 1
    })
    pressKey('Escape')
    await nextTick()
    // One synthesized cancel from requestClose(). (happy-dom fires no
    // native Esc default of its own — the pinned fact is that the
    // component's flow produces exactly one cancel, which the M2
    // mutation — requestClose removed — reddens.)
    expect(cancels).toBe(1)
    expect(dialog.open).toBe(false)
  })
})

// --- Stacked dialogs (review P0, round 1): only the top acts ---------------

const stacked: VueWrapper[] = []
const mountStacked = (): VueWrapper => {
  const wrapper = mount(BaseModal, {
    props: { open: true },
    slots: { default: TrapForm },
    attachTo: document.body,
    attrs: { id: `stacked-${stacked.length}` },
  })
  stacked.push(wrapper)
  return wrapper
}

describe('BaseModal stacked dialogs (only the top acts)', () => {
  afterEach(() => {
    for (const wrapper of stacked.splice(0)) wrapper.unmount()
  })

  it('Esc closes the TOP dialog alone; the lower stays open', async () => {
    const lower = mountStacked()
    const upper = mountStacked()
    const lowerEl = lower.find('dialog').element as HTMLDialogElement
    const upperEl = upper.find('dialog').element as HTMLDialogElement
    pressKey('Escape')
    await nextTick()
    expect(upperEl.open).toBe(false)
    expect(upper.emitted('close')).toEqual([['']])
    expect(lowerEl.open).toBe(true)
    expect(lower.emitted('close')).toBeUndefined()
    // The lower is now the top: the next Esc closes it.
    pressKey('Escape')
    await nextTick()
    expect(lowerEl.open).toBe(false)
  })

  it('Tab inside the top dialog is trapped by the TOP dialog, not a lower one', async () => {
    mountStacked()
    const upper = mountStacked()
    const upperEl = upper.find('dialog').element as HTMLDialogElement
    const upperLast = upperEl.querySelector('#trap-last') as HTMLElement
    const upperFirst = upperEl.querySelector('#trap-input') as HTMLElement
    // A lower dialog's pull-back would hijack the keydown (focus
    // outside the upper's focused control → "escaped" → preventDefault
    // + focus the LOWER's first) and freeze the cycle inside the top
    // window; the topmost trap cycles within the upper instead.
    upperLast.focus()
    pressKey('Tab')
    expect(document.activeElement).toBe(upperFirst)
    pressKey('Tab', true)
    expect(document.activeElement).toBe(upperLast)
  })

  it('the top close returns focus into the still-open lower dialog', async () => {
    const lower = mountStacked()
    const lowerEl = lower.find('dialog').element as HTMLDialogElement
    // The opener the upper remembers is wherever focus was — inside
    // the lower (its trap put it on the lower's first control).
    const lowerFocusBefore = document.activeElement
    expect(lowerEl.contains(lowerFocusBefore)).toBe(true)
    mountStacked()
    pressKey('Escape')
    await nextTick()
    expect(document.activeElement).toBe(lowerFocusBefore)
  })
})

// --- The module-level gate and listener hygiene ----------------------------

describe('BaseModal module state (review P1/P3, round 1)', () => {
  afterEach(() => {
    for (const wrapper of trapped.splice(0)) wrapper.unmount()
    for (const wrapper of stacked.splice(0)) wrapper.unmount()
  })

  it('useAnyDialogOpen() is true while any dialog is open, false after', async () => {
    const gate = useAnyDialogOpen()
    expect(gate.value).toBe(false)
    const wrapper = mountTrap()
    expect(gate.value).toBe(true)
    const second = mountStacked()
    expect(gate.value).toBe(true)
    ;(second.find('dialog').element as HTMLDialogElement).close()
    await nextTick()
    expect(gate.value).toBe(true)
    ;(wrapper.find('dialog').element as HTMLDialogElement).close()
    await nextTick()
    expect(gate.value).toBe(false)
    wrapper.unmount()
    second.unmount()
  })

  it('the document key listener is uninstalled on close (spy pin)', async () => {
    const spy = vi.spyOn(document, 'removeEventListener')
    const wrapper = mountTrap()
    const dialog = wrapper.find('dialog').element as HTMLDialogElement
    dialog.close()
    await nextTick()
    expect(wrapper.emitted('close')).toEqual([['']])
    // The uninstall actually runs (a leaked listener is a no-op under
    // the open guards today, so the DOM-API call is the observable
    // that catches its removal — the round-2 P3 falsifiability fix).
    expect(spy).toHaveBeenCalledWith('keydown', expect.any(Function), true)
    spy.mockRestore()
    // Behavioral consequence: a post-close Esc emits nothing.
    pressKey('Escape')
    await nextTick()
    expect(wrapper.emitted('close')).toEqual([['']])
    expect(dialog.open).toBe(false)
  })

  it('a stale close event arriving after a reopen leaves the reopened dialog alone', async () => {
    const gate = useAnyDialogOpen()
    const wrapper = mountTrap()
    const dialog = wrapper.find('dialog').element as HTMLDialogElement
    // Real browsers queue the close event as a task: a hide+show in
    // one task means the stale close fires on the REOPENED dialog.
    // happy-dom dispatches synchronously, so this test plays the UA —
    // it delivers the close event manually after the reopen.
    await wrapper.setProps({ open: false })
    await nextTick()
    await wrapper.setProps({ open: true })
    await nextTick()
    expect(dialog.open).toBe(true)
    expect(gate.value).toBe(true)
    dialog.dispatchEvent(new Event('close'))
    await nextTick()
    expect(dialog.open).toBe(true)
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(gate.value).toBe(true)
  })

  it('an owner-driven close does not re-emit close (the owner knows the result)', async () => {
    const holder: { wrapper: VueWrapper | null } = { wrapper: null }
    const wrapper = mount(BaseModal, {
      props: {
        open: true,
        'onUpdate:open': (value: boolean) => holder.wrapper?.setProps({ open: value }),
      },
      slots: { default: TrapForm },
      attachTo: document.body,
    })
    holder.wrapper = wrapper
    trapped.push(wrapper)
    // The owner closes: the model flips false, the dialog closes —
    // and the close event must NOT be re-emitted (a dialog-side
    // onClose mapping '' → hide('close') would overwrite the owner's
    // recorded result — the round-1 P2).
    await wrapper.setProps({ open: false })
    await nextTick()
    const dialog = wrapper.find('dialog').element as HTMLDialogElement
    expect(dialog.open).toBe(false)
    expect(wrapper.emitted('close')).toBeUndefined()
  })
})

// --- The error region (T-149 point 3; UI-011, NFR-018) ----------------------

const WIRE_ERROR: AppErrorWire = {
  code: 'E_NOT_A_REPO',
  message_key: 'errors.fallbackTitle',
  params: { path: '/tmp/repo' },
  details: null,
}

const ErrorForm = { template: '<form method="dialog"><button value="save">Save</button></form>' }

describe('BaseModal error region', () => {
  it('the error prop renders AppErrorAlert with role=alert inside the dialog', () => {
    const wrapper = mount(BaseModal, {
      props: { open: true, error: WIRE_ERROR },
      slots: { default: ErrorForm },
      global: { plugins: [i18n] },
      attachTo: document.body,
    })
    const dialog = wrapper.find('dialog')
    const alert = dialog.find('[role="alert"]')
    expect(alert.exists()).toBe(true)
    expect(alert.text()).not.toBe('')
    // The region leads the dialog's content flow (before the form).
    expect(dialog.element.firstElementChild?.classList.contains('modal-error')).toBe(true)
    wrapper.unmount()
  })

  it('no error and no slot renders no region', () => {
    const wrapper = mount(BaseModal, {
      props: { open: true },
      slots: { default: ErrorForm },
      attachTo: document.body,
    })
    expect(wrapper.find('.modal-error').exists()).toBe(false)
    wrapper.unmount()
  })

  it('the #error slot replaces the default rendering at the same position', () => {
    const wrapper = mount(BaseModal, {
      props: { open: true },
      slots: { default: ErrorForm, error: '<p class="custom-error">custom</p>' },
      attachTo: document.body,
    })
    const region = wrapper.find('.modal-error')
    expect(region.exists()).toBe(true)
    expect(region.find('[role="alert"]').exists()).toBe(false)
    expect(region.text()).toBe('custom')
    wrapper.unmount()
  })
})

// --- Mount-on-demand (T-149 point 4) ----------------------------------------

describe('BaseModal mount-on-demand', () => {
  afterEach(() => {
    for (const wrapper of trapped.splice(0)) wrapper.unmount()
  })

  it('a closed dialog carries no slot content; opening mounts it', async () => {
    const holder: { wrapper: VueWrapper | null } = { wrapper: null }
    const wrapper = mount(BaseModal, {
      props: {
        open: false,
        'onUpdate:open': (value: boolean) => holder.wrapper?.setProps({ open: value }),
      },
      slots: { default: TrapForm },
      attachTo: document.body,
    })
    holder.wrapper = wrapper
    trapped.push(wrapper)

    const dialog = wrapper.find('dialog').element as HTMLDialogElement
    expect(dialog.open).toBe(false)
    // Nothing rendered for the not-yet-opened window.
    expect(dialog.children.length).toBe(0)
    expect(wrapper.find('#trap-input').exists()).toBe(false)

    await wrapper.setProps({ open: true })
    await nextTick()
    expect(dialog.open).toBe(true)
    expect(wrapper.find('#trap-input').exists()).toBe(true)
    // And the focus sync still traps into the fresh content.
    expect(document.activeElement?.id).toBe('trap-input')
  })

  it('a dialog mounted already-open renders its content (the showcase path)', () => {
    mountTrap()
    expect(document.activeElement?.id).toBe('trap-input')
  })
})
