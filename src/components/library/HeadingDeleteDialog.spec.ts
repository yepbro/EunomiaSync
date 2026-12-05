// The delete-section confirmation's parity pin (T-571, the library
// bare-p sweep of D-492): the NFR-021 message line names itself
// through the visually-hidden span (the WebKitGTK bridge exposes bare
// block text as empty nodes — D-485 fact 3), and the visible twin is
// aria-hidden so a healthy engine reads it once.
import { afterEach, describe, expect, it } from 'vitest'
import { mount, TeleportStub } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import HeadingDeleteDialog from './HeadingDeleteDialog.vue'
import { useDialog, type Dialog } from '../ui/useDialog'
import { i18n } from '../../i18n'

const mounted: VueWrapper[] = []

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

describe('HeadingDeleteDialog parity pair (D-492, T-571)', () => {
  it('the message line names itself through the pair', () => {
    const dialog: Dialog<void, 'cancel' | 'delete' | 'close'> = useDialog()
    dialog.show(undefined)
    const wrapper = mount(HeadingDeleteDialog, {
      attachTo: document.body,
      // The T-549/D-485 root anchor teleports the dialog away — the
      // contract-pin idiom renders it in place (HeadingDialog.spec).
      global: { plugins: [i18n], stubs: { Teleport: TeleportStub } },
      props: { dialog },
    })
    mounted.push(wrapper)
    const message = wrapper.get('p.modal-text')
    // The name span must stay visible to AT — a doubly-hidden span
    // would silence the block while the text reads still pass
    // (review r1 P3-1).
    expect(message.get('.visually-hidden').attributes('aria-hidden')).toBeUndefined()
    expect(message.get('.visually-hidden').text()).toBe(
      "The section's instructions stay in place and become part of the previous section.",
    )
    expect(message.get('span[aria-hidden="true"]').text()).toBe(
      "The section's instructions stay in place and become part of the previous section.",
    )
  })
})
