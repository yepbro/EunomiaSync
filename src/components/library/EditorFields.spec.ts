// The editor name fields' parity pins (T-571, the library bare-p
// sweep of D-492): each inline error paragraph is its input's
// aria-describedby target — bare block text exposes empty nodes on
// the WebKitGTK bridge (D-485 fact 3), which would blank the field's
// description — so each names itself through the visually-hidden
// span, the visible twin aria-hidden.
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import EditorFields from './EditorFields.vue'
import type { FieldMessage } from './useInstructionDraft'
import { i18n } from '../../i18n'

const mounted: VueWrapper[] = []

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

const NAME_ERROR: FieldMessage = {
  key: 'library.editor.errInstructionNameDuplicate',
  params: {},
}
const VARIANT_ERROR: FieldMessage = {
  key: 'library.editor.errVariantNameDuplicate',
  params: {},
}

const mountFields = (options: {
  nameError: FieldMessage | null
  variantNameError: FieldMessage | null
}): VueWrapper =>
  mount(EditorFields, {
    global: { plugins: [i18n] },
    props: {
      nameError: options.nameError,
      variantNameError: options.variantNameError,
      instructionName: 'Alpha',
      variantName: 'Main',
    },
  })

describe('EditorFields parity pairs (D-492, T-571)', () => {
  it('both field errors name themselves through the pairs', () => {
    const wrapper = mountFields({ nameError: NAME_ERROR, variantNameError: VARIANT_ERROR })
    const paragraphs = wrapper.findAll('p.ps-error')
    expect(paragraphs).toHaveLength(2)
    // The name spans must stay visible to AT — a doubly-hidden span
    // would silence the describedby target while the reads still pass
    // (review r2 P3-2).
    expect(paragraphs[0]!.get('.visually-hidden').attributes('aria-hidden')).toBeUndefined()
    expect(paragraphs[0]!.get('.visually-hidden').text()).toBe(
      'A visible instruction already carries this name (case-insensitive).',
    )
    expect(paragraphs[0]!.get('span[aria-hidden="true"]').text()).toBe(
      'A visible instruction already carries this name (case-insensitive).',
    )
    expect(paragraphs[1]!.get('.visually-hidden').attributes('aria-hidden')).toBeUndefined()
    expect(paragraphs[1]!.get('.visually-hidden').text()).toBe(
      'This instruction already has a variant with this name (case-insensitive).',
    )
    expect(paragraphs[1]!.get('span[aria-hidden="true"]').text()).toBe(
      'This instruction already has a variant with this name (case-insensitive).',
    )
  })

  it('no error renders no pair (the paragraphs stay out of the layout)', () => {
    const wrapper = mountFields({ nameError: null, variantNameError: null })
    expect(wrapper.findAll('p.ps-error')).toHaveLength(0)
  })
})
