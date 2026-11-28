// The card's acceptance (T-190, D-15): warnings visible, Save
// available. The warnings render in the dialog's Preview panel
// alongside the sanitized body, and the Save button stays a plain,
// enabled submit — nothing in the warnings path may grow a
// save-blocking affordance ("warnings … that do not block saving").
// The dialog is mounted over a controlled fixture through the T-149
// dialog contract (a real useDialog state shown with the payload —
// the shape the owner binds; rebase adaptation, the original mount
// rode the pre-contract direct props), the backend is the vitest
// mock, and the assertion reads the DOM the user sees.
import { afterEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import InstructionEditorDialog from './InstructionEditorDialog.vue'
import { useDialog, type Dialog } from '../ui/useDialog'
import type { AppDialogs } from '../ui/app-dialogs'
import type { LibraryInstruction } from '../../stores/library/types'
import { i18n } from '../../i18n'

type EditorDialog = Dialog<
  AppDialogs['library.editor']['payload'],
  AppDialogs['library.editor']['result']
>

const instruction = (text: string): LibraryInstruction => ({
  kind: 'instruction',
  name: 'Commit messages',
  depth: 1,
  text,
  hidden: false,
  variants: [],
})

const mounted: VueWrapper[] = []
const dialogs: EditorDialog[] = []
const mountDialog = (text: string): VueWrapper => {
  const dialog = useDialog<
    AppDialogs['library.editor']['payload'],
    AppDialogs['library.editor']['result']
  >()
  dialog.show({ instruction: instruction(text) })
  dialogs.push(dialog)
  const wrapper = mount(InstructionEditorDialog, {
    global: { plugins: [i18n] },
    props: { dialog },
  })
  mounted.push(wrapper)
  return wrapper
}

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

/** Clicks the dialog's Preview tab and lets the command's answer land. */
const openPreview = async (wrapper: VueWrapper): Promise<void> => {
  await wrapper.findAll('[role="tab"]')[1]?.trigger('click')
  await flushPromises()
}

const saveButton = (wrapper: VueWrapper): HTMLButtonElement | undefined =>
  wrapper.findAll('button').find((button) => button.attributes('value') === 'save')?.element as
    HTMLButtonElement | undefined

describe('InstructionEditorDialog — the Preview tab acceptance (T-190)', () => {
  it('shows the warnings and keeps Save available', async () => {
    // The text ends inside an open fence: the mock answers with the
    // unclosed-fence warning for the opening line (3), the panel
    // shows it — and Save stays an enabled submit. The acceptance's
    // literal: предупреждения видны, Save доступен.
    const wrapper = mountDialog('Before.\n\n```js\nlet x = 1\n')
    await openPreview(wrapper)
    const warnings = wrapper.get('.ie-warnings-list')
    expect(warnings.attributes('hidden')).toBeUndefined()
    expect(warnings.get('li').text()).toBe('Unclosed code block starting at line 3')
    expect(wrapper.get('.ie-preview').text()).toContain('Before.')

    const save = saveButton(wrapper)
    expect(save).toBeDefined()
    expect(save?.disabled).toBe(false)
    expect(save?.hasAttribute('disabled')).toBe(false)
    expect(save?.textContent).toBe('Save')
  })

  it('keeps Save available on clean text too', async () => {
    const wrapper = mountDialog('Just a paragraph.')
    await openPreview(wrapper)
    expect(wrapper.get('.ie-warnings-list').attributes('hidden')).toBeDefined()
    expect(wrapper.get('.ie-warnings .ps-hint').text()).toBe('No Markdown warnings.')
    const save = saveButton(wrapper)
    expect(save).toBeDefined()
    expect(save?.disabled).toBe(false)
  })
})
