// The variant-deletion confirmation's parity pin (T-571, the folded
// VariantDeleteDialog residual of D-492): the NFR-021 message line
// names itself through the visually-hidden span (the WebKitGTK bridge
// exposes bare block text as empty nodes — D-485 fact 3), and the
// visible twin is aria-hidden so a healthy engine reads it once. The
// composed line single-sources through the component's `line`
// computed — the pin reads it as the shipped en copy's literals.
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import VariantDeleteDialog from './VariantDeleteDialog.vue'
import { useDialog, type Dialog } from '../ui/useDialog'
import { i18n } from '../../i18n'

const mounted: VueWrapper[] = []

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

const mountDialog = (payload: { variantName: string; affectedProjects: number }): VueWrapper => {
  const dialog: Dialog<
    { variantName: string; affectedProjects: number },
    'cancel' | 'delete' | 'close'
  > = useDialog()
  dialog.show(payload)
  const wrapper = mount(VariantDeleteDialog, {
    attachTo: document.body,
    global: { plugins: [i18n] },
    props: { dialog },
  })
  mounted.push(wrapper)
  return wrapper
}

describe('VariantDeleteDialog parity pair (D-492, T-571)', () => {
  it('the message line names itself through the pair', () => {
    const wrapper = mountDialog({ variantName: 'Scratch', affectedProjects: 2 })
    const message = wrapper.get('p.modal-text')
    // The name span must stay visible to AT — a doubly-hidden span
    // would silence the block while the text reads still pass
    // (review r1 P3-1).
    expect(message.get('.visually-hidden').attributes('aria-hidden')).toBeUndefined()
    expect(message.get('.visually-hidden').text()).toBe(
      'Delete the variant "Scratch"? Its assignments move to the main variant; 2 projects are affected.',
    )
    // The visible twin is aria-hidden with the same string — un-hiding
    // it reds here.
    expect(message.get('span[aria-hidden="true"]').text()).toBe(
      'Delete the variant "Scratch"? Its assignments move to the main variant; 2 projects are affected.',
    )
  })

  it('the singular count composes into the same pair', () => {
    const wrapper = mountDialog({ variantName: 'Solo', affectedProjects: 1 })
    const message = wrapper.get('p.modal-text')
    expect(message.get('.visually-hidden').text()).toBe(
      'Delete the variant "Solo"? Its assignments move to the main variant; 1 project is affected.',
    )
    expect(message.get('span[aria-hidden="true"]').text()).toBe(
      'Delete the variant "Solo"? Its assignments move to the main variant; 1 project is affected.',
    )
  })
})
