// The shared confirmation renderer's pins (T-150, UI-010, NFR-021):
// both modes — the plain confirm (title + explanation + Cancel/confirm
// button in one of the two tones) and the name-confirmation mode (the
// field renders, the confirm button stays DISABLED until the typed
// name matches). The close contract rides the T-149 machinery. On the
// happy-dom level (verified against the installed 21.0.4): the
// EXPLICIT submission path works — a real click on a submit button
// inside <form method="dialog"> writes returnValue, closes the dialog
// and fires close — so the result pins drive that real path; the
// IMPLICIT submission an Enter keydown in a text field would trigger
// is NOT implemented, so the Enter pins assert the seam the handler
// forwards to: the gated click landing on the confirm button. Esc is
// driven as a real keydown (BaseModal's owned Esc flow).
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { h, nextTick, withKeys } from 'vue'
import ConfirmDialog from './ConfirmDialog.vue'
import { useDialog, type Dialog } from './useDialog'
import type { ConfirmPayload, ConfirmResult } from './ConfirmDialog.vue'

const mounted: VueWrapper[] = []

const mountConfirm = (
  payload: ConfirmPayload,
  slots: Record<string, string> = {},
): { wrapper: VueWrapper; dialog: Dialog<ConfirmPayload, ConfirmResult> } => {
  const dialog = useDialog<ConfirmPayload, ConfirmResult>()
  dialog.show(payload)
  const wrapper = mount(ConfirmDialog, {
    props: { dialog },
    slots,
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return { wrapper, dialog }
}

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

// The payload copy is the test's own oracle (spec literals, not
// catalog keys — the renderer takes finished copy through the payload).
const PLAIN: ConfirmPayload = {
  title: 'Clear the column?',
  message: 'The assignments in this column return to the main variant.',
  confirmLabel: 'Continue',
  cancelLabel: 'Cancel',
  tone: 'danger',
}

const NAMED: ConfirmPayload = {
  title: 'Archive the project?',
  message: 'The project leaves the syncs; the folder and assignments stay.',
  confirmLabel: 'Archive',
  cancelLabel: 'Cancel',
  tone: 'danger',
  confirmName: 'EunomiaSync',
  nameLabel: 'Type the project name to confirm',
}

/** A real keydown event on the focused element (it bubbles to the
 * document-level capture listener BaseModal owns). */
const pressKey = (key: string): void => {
  const target = document.activeElement ?? document.body
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
}

const confirmOf = (wrapper: VueWrapper): HTMLButtonElement =>
  wrapper.find('button[value="confirm"]').element as HTMLButtonElement

describe('ConfirmDialog plain mode (the explanation + two buttons)', () => {
  it('the title and the explanation line render from the payload (a <p>)', () => {
    const { wrapper } = mountConfirm(PLAIN)
    expect(wrapper.find('h2').text()).toBe('Clear the column?')
    const line = wrapper.find('.modal-text')
    expect(line.element.tagName).toBe('P')
    // The parity pair (D-492): the visually-hidden span carries the
    // full message — the bridge's name for this block (a bare <p>
    // exposes empty on WebKitGTK, D-485 fact 3) — and the visible twin
    // is aria-hidden carrying the same string, so a healthy engine
    // reads the line exactly once.
    expect(line.get('.visually-hidden').text()).toBe(
      'The assignments in this column return to the main variant.',
    )
    expect(line.get('span[aria-hidden="true"]').text()).toBe(
      'The assignments in this column return to the main variant.',
    )
  })

  it('a danger tone confirm carries btn-danger, enabled, labeled by the payload', () => {
    const { wrapper } = mountConfirm(PLAIN)
    expect(confirmOf(wrapper).classList.contains('btn-danger')).toBe(true)
    expect(confirmOf(wrapper).classList.contains('btn-primary')).toBe(false)
    expect(confirmOf(wrapper).disabled).toBe(false)
    expect(confirmOf(wrapper).textContent?.trim()).toBe('Continue')
  })

  it('a primary tone confirm carries btn-primary, enabled, labeled by the payload', () => {
    const { wrapper } = mountConfirm({ ...PLAIN, tone: 'primary' })
    expect(confirmOf(wrapper).classList.contains('btn-primary')).toBe(true)
    expect(confirmOf(wrapper).classList.contains('btn-danger')).toBe(false)
    // The enabled half of this pin is the plain mode's dead-end guard:
    // a regression that disabled every plain confirm would otherwise
    // ship nine dialogs nobody can pass (review round 1, P1-1).
    expect(confirmOf(wrapper).disabled).toBe(false)
    expect(confirmOf(wrapper).textContent?.trim()).toBe('Continue')
  })

  it('the actions row is cancel-first (the Enter hazard analysis rests on that order)', () => {
    const { wrapper } = mountConfirm(PLAIN)
    const order = wrapper
      .findAll('.modal-actions button')
      .map((button) => button.attributes('value'))
    // The implicit submitter is the FIRST submit button in tree order
    // (HTML Standard §4.10.21.2) — Cancel. A reorder silently flips
    // which arm an unhandled Enter resolves (review round 2, P3-4).
    expect(order).toEqual(['cancel', 'confirm'])
  })

  it('the cancel button is a plain ghost button carrying the payload label', () => {
    const { wrapper } = mountConfirm(PLAIN)
    const cancel = wrapper.find('button[value="cancel"]').element as HTMLButtonElement
    expect(cancel.classList.contains('btn-ghost')).toBe(true)
    expect(cancel.textContent?.trim()).toBe('Cancel')
  })

  it('a real cancel click closes the round with the cancel result', async () => {
    const { wrapper, dialog } = mountConfirm(PLAIN)
    ;(wrapper.find('button[value="cancel"]').element as HTMLButtonElement).click()
    await nextTick()
    expect(dialog.open).toBe(false)
    expect(dialog.result).toBe('cancel')
  })

  it('a real confirm click closes the round with the confirm result', async () => {
    const { wrapper, dialog } = mountConfirm(PLAIN)
    // The real explicit-submission path (happy-dom implements it):
    // click → form method="dialog" submit → returnValue → close.
    confirmOf(wrapper).click()
    await nextTick()
    expect(dialog.open).toBe(false)
    expect(dialog.result).toBe('confirm')
  })

  it('Esc resolves the canonical close (the T-149 machinery, unmodified)', async () => {
    const { dialog } = mountConfirm(PLAIN)
    pressKey('Escape')
    await nextTick()
    expect(dialog.open).toBe(false)
    expect(dialog.result).toBe('close')
  })

  it("focus lands on the cancel button (the actions row is the plain mode's first stop)", () => {
    const { wrapper } = mountConfirm(PLAIN)
    expect(document.activeElement).toBe(wrapper.find('button[value="cancel"]').element)
  })

  it('the #message slot replaces the payload line (a <div> — block content safe)', () => {
    const { wrapper } = mountConfirm(PLAIN, {
      message: '<ul><li>one</li><li>two</li></ul>',
    })
    const line = wrapper.find('.modal-text')
    // Block content must not nest in a <p> (review round 1, P3-7):
    // the slot arm renders a div and keeps the list intact.
    expect(line.element.tagName).toBe('DIV')
    expect(line.findAll('li').length).toBe(2)
  })

  it('no message and no slot renders no line', () => {
    const { wrapper } = mountConfirm({
      title: 'Proceed?',
      confirmLabel: 'Yes',
      cancelLabel: 'No',
      tone: 'primary',
    })
    expect(wrapper.find('.modal-text').exists()).toBe(false)
  })
})

describe('ConfirmDialog name mode (UI-010: type the name to confirm)', () => {
  it('the field renders under its label, associated by for/id', () => {
    const { wrapper } = mountConfirm(NAMED)
    const input = wrapper.find('input')
    const label = wrapper.find('label')
    expect(input.exists()).toBe(true)
    expect(label.attributes('for')).toBe(input.attributes('id'))
    expect(label.text()).toBe('Type the project name to confirm')
  })

  it('focus lands on the name field (the opening hands the field over)', () => {
    const { wrapper } = mountConfirm(NAMED)
    expect(document.activeElement).toBe(wrapper.find('input').element)
  })

  it('the confirm button starts disabled', () => {
    const { wrapper } = mountConfirm(NAMED)
    expect(confirmOf(wrapper).disabled).toBe(true)
  })

  it('typing the exact name enables the confirm button, whose label rides the payload', async () => {
    const { wrapper } = mountConfirm(NAMED)
    expect(confirmOf(wrapper).textContent?.trim()).toBe('Archive')
    await wrapper.find('input').setValue('EunomiaSync')
    expect(confirmOf(wrapper).disabled).toBe(false)
  })

  it('a wrong name keeps the confirm disabled', async () => {
    const { wrapper } = mountConfirm(NAMED)
    await wrapper.find('input').setValue('eunomiasync')
    expect(confirmOf(wrapper).disabled).toBe(true)
  })

  it('surrounding whitespace still matches (the comparison is trimmed)', async () => {
    const { wrapper } = mountConfirm(NAMED)
    await wrapper.find('input').setValue('  EunomiaSync  ')
    expect(confirmOf(wrapper).disabled).toBe(false)
  })

  it('an empty target never opens the gate (the gate fails closed)', async () => {
    const { wrapper } = mountConfirm({ ...NAMED, confirmName: '' })
    expect(confirmOf(wrapper).disabled).toBe(true)
    // Even a whitespace-typed field stays shut: the target is empty,
    // there is nothing that could match it (review round 1, P2-2).
    await wrapper.find('input').setValue('   ')
    expect(confirmOf(wrapper).disabled).toBe(true)
  })

  it('a padded target matches its trimmed form (the comparison is symmetric)', async () => {
    const { wrapper } = mountConfirm({ ...NAMED, confirmName: '  EunomiaSync  ' })
    await wrapper.find('input').setValue('EunomiaSync')
    expect(confirmOf(wrapper).disabled).toBe(false)
  })

  it('a real confirm click after a matched name closes with the confirm result', async () => {
    const { wrapper, dialog } = mountConfirm(NAMED)
    await wrapper.find('input').setValue('EunomiaSync')
    // The real explicit-submission path from the name mode too: the
    // enabled gate, the click, the dialog's own close contract.
    confirmOf(wrapper).click()
    await nextTick()
    expect(dialog.open).toBe(false)
    expect(dialog.result).toBe('confirm')
  })

  it('Enter in the field with a matched name submits through the confirm button', async () => {
    const { wrapper } = mountConfirm(NAMED)
    await wrapper.find('input').setValue('EunomiaSync')
    const clicks: Event[] = []
    confirmOf(wrapper).addEventListener('click', (event) => clicks.push(event))
    await wrapper.find('input').trigger('keydown.enter')
    // The pinned seam: happy-dom does not implement the IMPLICIT
    // submission an Enter keydown triggers, so the pin asserts what
    // the handler forwards — the click on the confirm button (whose
    // explicit path the real-click pins drive end to end).
    expect(clicks.length).toBe(1)
  })

  it('Enter with an unmatched name submits nothing and the dialog stays open', async () => {
    const { wrapper, dialog } = mountConfirm(NAMED)
    const clicks: Event[] = []
    confirmOf(wrapper).addEventListener('click', (event) => clicks.push(event))
    await wrapper.find('input').trigger('keydown.enter')
    // The click count is the submission seam (see above); the dialog's
    // own state is the OUTCOME pin — this test stays meaningful even if
    // the handler changed to resolve directly (review round 1, P3-8).
    expect(clicks.length).toBe(0)
    expect(dialog.open).toBe(true)
    expect(dialog.result).toBeNull()
  })

  it('a fresh opening starts from an empty field and a disabled confirm again', async () => {
    const { wrapper, dialog } = mountConfirm(NAMED)
    await wrapper.find('input').setValue('EunomiaSync')
    expect(confirmOf(wrapper).disabled).toBe(false)
    dialog.hide('close')
    await nextTick()
    dialog.show(NAMED)
    await nextTick()
    expect((wrapper.find('input').element as HTMLInputElement).value).toBe('')
    expect(confirmOf(wrapper).disabled).toBe(true)
  })

  it('a re-show while open restarts the gate on the new question too', async () => {
    const { wrapper, dialog } = mountConfirm(NAMED)
    await wrapper.find('input').setValue('EunomiaSync')
    expect(confirmOf(wrapper).disabled).toBe(false)
    // The same mounted dialog, re-shown while open with a different
    // target: the typed value must not leak into the fresh question
    // (review round 1, P3-9).
    dialog.show({ ...NAMED, confirmName: 'yepbro/site' })
    await nextTick()
    expect((wrapper.find('input').element as HTMLInputElement).value).toBe('')
    expect(confirmOf(wrapper).disabled).toBe(true)
  })

  it('the #name-field slot keeps the label association, the value, the gate and the Enter path', async () => {
    // The consumer's replacement field, wired exactly as the slot's
    // contract demands: inputId onto the input, value bound (the
    // <output> mirrors it), update on input, onEnter on Enter.
    const dialog = useDialog<ConfirmPayload, ConfirmResult>()
    dialog.show(NAMED)
    const wrapper = mount(ConfirmDialog, {
      props: { dialog },
      attachTo: document.body,
      slots: {
        'name-field': (slotProps: {
          readonly value: string
          readonly update: (value: string) => void
          readonly inputId: string
          readonly onEnter: (event: KeyboardEvent) => void
        }) => [
          h('input', {
            id: slotProps.inputId,
            value: slotProps.value,
            autocomplete: 'off',
            class: 'ps-input',
            onInput: (event: Event) => slotProps.update((event.target as HTMLInputElement).value),
            // The render-function form of a template's @keydown.enter:
            // withKeys compares the key case-insensitively (happy-dom
            // delivers 'enter' from trigger('keydown.enter'); a
            // hand-rolled === 'Enter' check would miss it — found by
            // this very pin's first run).
            onKeydown: withKeys((event: KeyboardEvent) => slotProps.onEnter(event), ['enter']),
          }),
          h('output', () => slotProps.value),
        ],
      },
    })
    mounted.push(wrapper)
    // The visible label points at the CUSTOM field (no dangling for).
    const custom = wrapper.find('input')
    expect(wrapper.find('label').attributes('for')).toBe(custom.attributes('id'))
    // The documented `value` prop carries the typed state (round 2,
    // P3-3): the mirror starts empty and tracks the typing.
    expect(wrapper.find('output').text()).toBe('')
    await custom.setValue('EunomiaSync')
    expect(wrapper.find('output').text()).toBe('EunomiaSync')
    // The gate still works through the consumer's update.
    expect(confirmOf(wrapper).disabled).toBe(false)
    // And Enter rides the gated confirm path (the click seam).
    const clicks: Event[] = []
    confirmOf(wrapper).addEventListener('click', (event) => clicks.push(event))
    await custom.trigger('keydown.enter')
    expect(clicks.length).toBe(1)
  })
})
