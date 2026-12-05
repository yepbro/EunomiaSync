// The restore-variant confirmation's parity pin (T-571, the library
// bare-p sweep of D-492): the NFR-021 message line names itself
// through the visually-hidden span (the WebKitGTK bridge exposes bare
// block text as empty nodes — D-485 fact 3), and the visible twin is
// aria-hidden so a healthy engine reads it once.
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import RestoreVariantDialog from './RestoreVariantDialog.vue'
import { useDialog, type Dialog } from '../ui/useDialog'
import { i18n } from '../../i18n'

const mounted: VueWrapper[] = []

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

describe('RestoreVariantDialog parity pair (D-492, T-571)', () => {
  it('the message line names itself through the pair', () => {
    const dialog: Dialog<{ variantName: string }, 'cancel' | 'restore' | 'close'> = useDialog()
    dialog.show({ variantName: 'Scratch' })
    const wrapper = mount(RestoreVariantDialog, {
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
      'Restore the variant "Scratch"? It comes back with its name and text; no version is erased.',
    )
    expect(message.get('span[aria-hidden="true"]').text()).toBe(
      'Restore the variant "Scratch"? It comes back with its name and text; no version is erased.',
    )
  })
})
