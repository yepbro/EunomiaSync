// The bulk-assign dialog’s widened contract — the component battery
// (T-183, D-347 reading 10). The oracles over the REAL markup: the
// project checkboxes write the `selection` model (the ids, the
// ScanDialog posture) and read it back; the variant radios write the
// `variantId` model with the MAIN choice checked by default (the
// wire’s null — D-314’s active-main selector posture; the demo’s
// "first radio checked" fact with the served semantics); the main row
// renders the "Main (main variant)" label; the block hides without
// choices; the Apply button stays the dialog’s own method="dialog"
// outcome re-emitted as the typed result (the T-364 presentational
// posture — no sends inside). The flow that consumes these models is
// useBulkAssignFlow.spec.ts’s. BaseModal renders a native <dialog> —
// the mount attaches (its own spec’s pattern), the queries read the
// document.
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'
import BulkAssignDialog from './BulkAssignDialog.vue'
import type { BulkAssignPayload, BulkAssignResult } from './BulkAssignDialog.vue'
import { i18n } from '../../i18n'
import { useDialog } from '../ui/useDialog'

const mounted: VueWrapper[] = []

const options = (): BulkAssignPayload['projects'] => [
  { id: 'p-1', name: 'EunomiaSync', color: '#2563eb', unavailable: false },
  { id: 'p-2', name: 'Site', color: '#16a34a', unavailable: false },
]

const variants = (): BulkAssignPayload['variants'] => [
  { id: null, name: 'Main' },
  { id: 'v-alt', name: 'Variant 1' },
]

/** The owner harness: the dialog state plus the two models under real
 *  v-model bindings (the App.vue posture, miniature). The models ride
 *  NESTED (the exposed proxy unwraps top-level refs — the tests need
 *  the refs themselves). */
const Harness = defineComponent({
  components: { BulkAssignDialog },
  props: { payload: { type: Object, required: true } },
  setup(props, { expose }) {
    const dialog = useDialog<BulkAssignPayload, BulkAssignResult>()
    dialog.show(props.payload as BulkAssignPayload)
    const selection = ref<readonly string[]>([])
    const variantId = ref<string | null>(null)
    expose({ dialog, models: { selection, variantId } })
    return { dialog, selection, variantId }
  },
  template:
    '<BulkAssignDialog v-if="dialog.open" :dialog="dialog" v-model:selection="selection" v-model:variant-id="variantId" />',
})

const mountDialog = (payload: BulkAssignPayload) => {
  const wrapper = mount(Harness, {
    global: { plugins: [i18n] },
    props: { payload },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  const exposed = wrapper.vm as unknown as {
    dialog: ReturnType<typeof useDialog<BulkAssignPayload, BulkAssignResult>>
    models: {
      selection: { value: readonly string[] }
      variantId: { value: string | null }
    }
  }
  return { ...exposed.models, dialog: exposed.dialog, wrapper }
}

const query = <T extends Element>(selector: string): T => {
  const node = document.body.querySelector<T>(selector)
  if (node === null) throw new Error(`no ${selector} in the open dialog`)
  return node
}

const allQuery = <T extends Element>(selector: string): NodeListOf<T> =>
  document.body.querySelectorAll<T>(selector)

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

describe('BulkAssignDialog: the project multi-select (the ids model)', () => {
  it('checking and unchecking write the selection model — the ids, not the names', async () => {
    const { selection } = mountDialog({ projects: options() })
    const boxes = allQuery<HTMLInputElement>('.bulk-projects input')
    expect(boxes).toHaveLength(2)

    boxes[0]!.checked = true
    boxes[0]!.dispatchEvent(new Event('change'))
    await nextTick()
    expect([...selection.value]).toEqual(['p-1'])

    boxes[1]!.checked = true
    boxes[1]!.dispatchEvent(new Event('change'))
    await nextTick()
    expect([...selection.value]).toEqual(['p-1', 'p-2'])

    boxes[0]!.checked = false
    boxes[0]!.dispatchEvent(new Event('change'))
    await nextTick()
    expect([...selection.value]).toEqual(['p-2'])
  })

  it('the model renders back into the checkboxes — the controlled fact', async () => {
    const { selection } = mountDialog({ projects: options() })
    selection.value = ['p-2']
    await nextTick()
    const boxes = allQuery<HTMLInputElement>('.bulk-projects input')
    expect(boxes[0]!.checked).toBe(false)
    expect(boxes[1]!.checked).toBe(true)
  })

  it('the color dot and the display name render per option (the mock-up row facts)', () => {
    mountDialog({ projects: options() })
    const rows = allQuery('.bulk-projects .bulk-row')
    expect(rows).toHaveLength(2)
    expect(rows[0]!.textContent).toContain('EunomiaSync')
    const dot = rows[0]!.querySelector<HTMLElement>('.proj-color')
    expect(dot?.style.getPropertyValue('--c')).toBe('#2563eb')
  })
})

describe('BulkAssignDialog: the unavailable marking (T-450)', () => {
  /** One available and one unavailable option: the marking explains
   *  why a checked row will not enter the send (row-bulk's
   *  unavailable law), it never forbids the check. */
  const markingOptions = (): BulkAssignPayload['projects'] => [
    { id: 'p-1', name: 'Live', color: '#2563eb', unavailable: false },
    { id: 'p-2', name: 'Offline', color: '#16a34a', unavailable: true },
  ]

  it('an unavailable option renders the circle-slash and the sr text; an available one carries no marking', () => {
    mountDialog({ projects: markingOptions() })
    const rows = allQuery<HTMLLabelElement>('label.bulk-row')
    expect(rows).toHaveLength(2)
    const live = rows[0]!
    const off = rows[1]!
    expect(live.classList.contains('bulk-row--unavailable')).toBe(false)
    expect(live.querySelector('.bulk-off-icon')).toBeNull()
    expect(live.querySelector('.visually-hidden')).toBeNull()
    expect(off.classList.contains('bulk-row--unavailable')).toBe(true)
    expect(off.querySelector('.bulk-off-icon')).not.toBeNull()
    // The sr text rides the column header's own key — one status
    // sentence across the surfaces (no invented tooltip copy).
    expect(off.querySelector('.visually-hidden')?.textContent).toBe('unavailable')
  })

  it('the checkbox stays live on an unavailable option — the marking explains, it does not forbid', async () => {
    const { selection } = mountDialog({ projects: markingOptions() })
    const boxes = allQuery<HTMLInputElement>('.bulk-projects input')
    // The forbidden mutation here is the control going disabled: the
    // pin asserts the enabled + un-aria-disabled pair (the MatrixCell
    // idiom) and drives a REAL click — which a disabled control
    // suppresses — so the marking cannot quietly forbid the check.
    expect(boxes[1]!.disabled).toBe(false)
    expect(boxes[1]!.getAttribute('aria-disabled')).toBeNull()
    boxes[1]!.click()
    await nextTick()
    expect([...selection.value]).toEqual(['p-2'])
  })
})

describe('BulkAssignDialog: the variant radios (the wire id model)', () => {
  it('the MAIN choice (the wire’s null) is checked by default', () => {
    const { variantId } = mountDialog({ projects: options(), variants: variants() })
    const radios = allQuery<HTMLInputElement>('.bulk-variants input')
    expect(radios).toHaveLength(2)
    expect(radios[0]!.checked).toBe(true)
    expect(radios[1]!.checked).toBe(false)
    expect(variantId.value).toBeNull()
  })

  it('picking the alternative writes its id; the main renders the "Main (main variant)" label', async () => {
    const { variantId } = mountDialog({ projects: options(), variants: variants() })
    const rows = allQuery('.bulk-variants .bulk-row')
    expect(rows[0]!.textContent).toContain('Main (main variant)')
    expect(rows[1]!.textContent).toContain('Variant 1')

    const radios = allQuery<HTMLInputElement>('.bulk-variants input')
    radios[1]!.checked = true
    radios[1]!.dispatchEvent(new Event('change'))
    await nextTick()
    expect(variantId.value).toBe('v-alt')
  })

  it('no choices — the block hides', () => {
    mountDialog({ projects: options() })
    expect(document.body.querySelector('.bulk-variants')).toBeNull()
  })
})

describe('BulkAssignDialog: the typed close (the T-364 presentational posture)', () => {
  it('apply rides the dialog’s typed result; no send, no flow inside', async () => {
    const { dialog } = mountDialog({ projects: options() })
    query<HTMLButtonElement>('.modal form button[value="apply"]').click()
    await nextTick()
    expect(dialog.result).toBe('apply')
    expect(dialog.open).toBe(false)
    expect(dialog.payload?.projects).toHaveLength(2)
  })
})
