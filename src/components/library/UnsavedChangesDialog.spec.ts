// The unsaved-changes guard's parity pin (T-571, the library bare-p
// sweep of D-492): the NFR-021 message line names itself through the
// visually-hidden span (the WebKitGTK bridge exposes bare block text
// as empty nodes — D-485 fact 3), and the visible twin is aria-hidden
// so a healthy engine reads it once.
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import UnsavedChangesDialog from './UnsavedChangesDialog.vue'
import { useDialog, type Dialog } from '../ui/useDialog'
import { i18n } from '../../i18n'

const mounted: VueWrapper[] = []

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

describe('UnsavedChangesDialog parity pair (D-492, T-571)', () => {
  it('the message line names itself through the pair', () => {
    const dialog: Dialog<void, 'keep' | 'discard' | 'close'> = useDialog()
    dialog.show(undefined)
    const wrapper = mount(UnsavedChangesDialog, {
      attachTo: document.body,
      global: { plugins: [i18n] },
      props: { dialog },
    })
    mounted.push(wrapper)
    const message = wrapper.get('p.modal-text')
    // The name span must stay visible to AT — a doubly-hidden span
    // would silence the block while the text reads still pass
    // (review r1 P3-1).
    expect(message.get('.visually-hidden').attributes('aria-hidden')).toBeUndefined()
    expect(message.get('.visually-hidden').text()).toBe(
      'The instruction has unsaved changes. Close the editor and discard them?',
    )
    expect(message.get('span[aria-hidden="true"]').text()).toBe(
      'The instruction has unsaved changes. Close the editor and discard them?',
    )
  })
})
