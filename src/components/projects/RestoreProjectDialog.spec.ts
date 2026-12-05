// The restore-project confirmation's parity pin (T-577, the D-506
// residual): the NFR-021 message line names itself through the
// visually-hidden span (the WebKitGTK bridge exposes bare block text
// as empty nodes — D-485 fact 3), and the visible twin is aria-hidden
// so a healthy engine reads it once. The composed line single-sources
// through the component's `line` computed — the pin reads it as the
// shipped en copy's literals.
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import RestoreProjectDialog from './RestoreProjectDialog.vue'
import { useDialog, type Dialog } from '../ui/useDialog'
import { i18n } from '../../i18n'

const mounted: VueWrapper[] = []

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

describe('RestoreProjectDialog parity pair (D-506, T-577)', () => {
  it('the message line names itself through the pair', () => {
    const dialog: Dialog<{ projectName: string }, 'cancel' | 'restore' | 'close'> = useDialog()
    dialog.show({ projectName: 'Archived Notes' })
    const wrapper = mount(RestoreProjectDialog, {
      attachTo: document.body,
      global: { plugins: [i18n] },
      props: { dialog },
    })
    mounted.push(wrapper)
    const message = wrapper.get('p.modal-text')
    // The name span must stay visible to AT — a doubly-hidden span
    // would silence the block while the text reads still pass
    // (the D-506 review r1 P3-1 lesson).
    expect(message.get('.visually-hidden').attributes('aria-hidden')).toBeUndefined()
    expect(message.get('.visually-hidden').text()).toBe(
      '"Archived Notes" will be restored. The project comes back active with all its assignments, and its path is removed from the excluded paths so a scan can find it again.',
    )
    // The visible twin is aria-hidden with the same string —
    // un-hiding it reds here.
    expect(message.get('span[aria-hidden="true"]').text()).toBe(
      '"Archived Notes" will be restored. The project comes back active with all its assignments, and its path is removed from the excluded paths so a scan can find it again.',
    )
  })
})
