import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { useDialogs } from './useDialogs'
import { useAppDialogs } from './app-dialogs'
import type { Dialog } from './useDialog'
import type { MountedDialog } from './useDialogs'

// The app-level owner's contract (T-149 point 2): open(kind, payload)
// mounts the kind's window ONLY when opened (mount-on-demand, point 4)
// and resolves the promise with the typed result the window closed
// with (point 5); `current` carries the open windows bottom→top — the
// app-registry stack the render point maps to `<component :is>` (its
// length is the registry-scoped count, NOT the §11.3 shortcut gate:
// that gate is useAnyDialogOpen() from BaseModal's module, covering
// locally-owned dialogs too — the round-1 correction); and a window
// opened on top of another keeps the lower one mounted (the spec's
// Settings on top of an open dialog). The harness mirrors App.vue's
// render point (the stack as <component :is>); the probes are the
// dialog components
// in miniature: the owner's Dialog object as a prop, hide() through it.

interface ProbeContract {
  a: { payload: number; result: 'confirm' | 'close' }
  b: { payload: string; result: 'cancel' | 'close' }
}

const ProbeA = defineComponent({
  props: {
    dialog: { type: Object, required: true },
  },
  setup(props) {
    const d = props.dialog as Dialog<number, 'confirm' | 'close'>
    return { hide: () => d.hide('confirm') }
  },
  template: '<button class="probe-a" @click="hide">a</button>',
})

const ProbeB = defineComponent({
  props: {
    dialog: { type: Object, required: true },
  },
  setup(props) {
    const d = props.dialog as Dialog<string, 'cancel' | 'close'>
    return { hide: () => d.hide('cancel') }
  },
  template: '<button class="probe-b" @click="hide">b</button>',
})

const Harness = defineComponent({
  setup(_, { expose }) {
    const dialogs = useDialogs<ProbeContract>({ a: ProbeA, b: ProbeB })
    expose({ dialogs })
    // The computed itself (not its value): the template's v-for must
    // re-run on every stack change.
    return { current: dialogs.current }
  },
  template:
    '<div><component :is="entry.component" v-for="entry in current" :key="entry.uid" :dialog="entry.dialog" /></div>',
})

let harness: VueWrapper | null = null

const mountHarness = (): {
  wrapper: VueWrapper
  dialogs: ReturnType<typeof useDialogs<ProbeContract>>
} => {
  const wrapper = mount(Harness, { attachTo: document.body })
  harness = wrapper
  const dialogs = (
    wrapper.vm as unknown as { dialogs: ReturnType<typeof useDialogs<ProbeContract>> }
  ).dialogs
  return { wrapper, dialogs }
}

afterEach(() => {
  harness?.unmount()
  harness = null
})

describe('useDialogs', () => {
  it('open() outside a provider scope is the wiring bug useAppDialogs exists for', () => {
    // The bare call IS the wiring bug — but before it throws, the
    // instance-less inject() inside useAppDialogs() warns through
    // console.warn directly: no mount exists to hang a warnHandler
    // off, and runtime-core's warn$1 consults the handler only with a
    // current instance (D-433). This site filter is the T-443 posture
    // carried to the console level: it allowlists exactly the pin's
    // own by-product class and re-emits every other class into the
    // gate chain (src/test/vue-warn-gate.ts); the saved function is
    // restored even when the assertion fails.
    // The saved reference (not a bound copy) is what gets restored:
    // at this point console.warn is the gate's wrapper (the setup
    // file ran before this spec), and the finally must put back
    // exactly that function (round-1 P3-2).
    const saved = console.warn
    const siteFilter: typeof saved = (...args) => {
      const first = args[0]
      if (
        typeof first === 'string' &&
        first.startsWith('[Vue warn]: inject() can only be used inside setup()')
      ) {
        return
      }
      saved(...args)
    }
    console.warn = siteFilter
    try {
      expect(() => useAppDialogs()).toThrow(/outside the App-level dialog provider/)
    } finally {
      console.warn = saved
    }
  })
  it('mounts a kind only when opened — a closed window costs nothing', async () => {
    const { wrapper, dialogs } = mountHarness()
    expect(wrapper.find('.probe-a').exists()).toBe(false)
    expect(dialogs.current.value).toEqual([])
    const p = dialogs.open('a', 1)
    void p
    await nextTick()
    expect(wrapper.find('.probe-a').exists()).toBe(true)
    expect(dialogs.current.value.map((entry: MountedDialog) => entry.kind)).toEqual(['a'])
  })

  it('the payload reaches the window through the dialog prop (falsifiable: the value is pinned)', async () => {
    const { dialogs } = mountHarness()
    dialogs.open('a', 41)
    dialogs.open('b', 'payload-b')
    await nextTick()
    expect(dialogs.current.value[0]?.dialog.payload).toBe(41)
    expect(dialogs.current.value[1]?.dialog.payload).toBe('payload-b')
  })

  it('closing resolves open() with the typed result and unmounts', async () => {
    const { wrapper, dialogs } = mountHarness()
    const promise = dialogs.open('a', 1)
    await nextTick()
    await wrapper.find('.probe-a').trigger('click')
    await expect(promise).resolves.toBe('confirm')
    expect(wrapper.find('.probe-a').exists()).toBe(false)
    expect(dialogs.current.value).toEqual([])
  })

  it('a window opened on top keeps the lower one mounted (§11.3)', async () => {
    const { wrapper, dialogs } = mountHarness()
    const promiseA = dialogs.open('a', 1)
    const promiseB = dialogs.open('b', 'payload-b')
    await nextTick()
    // Both mounted, bottom→top.
    expect(wrapper.find('.probe-a').exists()).toBe(true)
    expect(wrapper.find('.probe-b').exists()).toBe(true)
    expect(dialogs.current.value.map((entry: MountedDialog) => entry.kind)).toEqual(['a', 'b'])
    // Closing the TOP window resolves only its promise; the lower
    // window stays.
    await wrapper.find('.probe-b').trigger('click')
    await expect(promiseB).resolves.toBe('cancel')
    await nextTick()
    expect(wrapper.find('.probe-b').exists()).toBe(false)
    expect(wrapper.find('.probe-a').exists()).toBe(true)
    expect(dialogs.current.value.map((entry: MountedDialog) => entry.kind)).toEqual(['a'])
    // Then the lower one.
    await wrapper.find('.probe-a').trigger('click')
    await expect(promiseA).resolves.toBe('confirm')
    expect(dialogs.current.value).toEqual([])
  })

  it('the registry stack length is zero exactly while no app window is open (render point state — the §11.3 shortcut gate itself is useAnyDialogOpen)', async () => {
    const { wrapper, dialogs } = mountHarness()
    expect(dialogs.current.value.length).toBe(0)
    const promiseA = dialogs.open('a', 1)
    expect(dialogs.current.value.length).toBe(1)
    const promiseB = dialogs.open('b', 'x')
    expect(dialogs.current.value.length).toBe(2)
    await nextTick()
    await wrapper.find('.probe-b').trigger('click')
    await promiseB
    expect(dialogs.current.value.length).toBe(1)
    await nextTick()
    await wrapper.find('.probe-a').trigger('click')
    await promiseA
    expect(dialogs.current.value.length).toBe(0)
  })
})
