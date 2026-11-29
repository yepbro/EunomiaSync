// The useCopy extraction's pins (T-160, M5): copyText puts the text on
// the clipboard through the async API and falls back to the
// execCommand textarea when the API is missing or refuses; a total
// failure answers false (never an unhandled rejection); the feedback
// state flips 'copied'/'failed' and reverts to 'idle' after the
// CALLER's delay — the parameter that lets AppErrorAlert keep its
// 2.5 s while the settings window runs PRJ-008's 1.5 s. The oracles
// are the observable states and the clipboard/execCommand calls, not
// the component internals.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, nextTick } from 'vue'
import { copyText, useCopyFeedback } from './useCopy'
// happy-dom exposes neither navigator.clipboard nor a working
// execCommand copy; every test installs the surface it drives and
// restores the real (missing) one afterwards.
const realClipboard = navigator.clipboard
const realExecCommand = document.execCommand

beforeEach(() => {
  vi.restoreAllMocks()
})

afterEach(() => {
  Object.defineProperty(navigator, 'clipboard', {
    value: realClipboard,
    configurable: true,
    writable: true,
  })
  document.execCommand = realExecCommand
})

/** Mounts a one-fact harness around the composable and returns its handles:
 * `text()` renders the current feedback state the way a button label would. */
function mountFeedback(revertAfterMs: number): {
  text: () => string
  copy: (text: string) => Promise<void>
} {
  let copyFn: ((text: string) => Promise<void>) | null = null
  const Harness = defineComponent({
    setup() {
      const { state, copy } = useCopyFeedback(revertAfterMs)
      copyFn = copy
      return () =>
        state.value === 'copied' ? 'Copied' : state.value === 'failed' ? 'Copy failed' : 'Copy'
    },
  })
  const wrapper = mount(Harness)
  return {
    text: () => wrapper.text(),
    copy: (text: string) => {
      if (copyFn === null) throw new Error('harness drift')
      return copyFn(text)
    },
  }
}

describe('copyText', () => {
  it('writes through the async clipboard API when present', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
      writable: true,
    })
    await expect(copyText('envelope-json')).resolves.toBe(true)
    expect(writeText).toHaveBeenCalledWith('envelope-json')
  })

  it('falls back to execCommand when the clipboard API refuses', async () => {
    const writeText = vi.fn().mockRejectedValue(new DOMException('denied', 'NotAllowedError'))
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
      writable: true,
    })
    const execCommand = vi.fn().mockReturnValue(true)
    document.execCommand = execCommand as unknown as typeof document.execCommand
    await expect(copyText('envelope-json')).resolves.toBe(true)
    expect(execCommand).toHaveBeenCalledWith('copy')
  })

  it('falls back when the clipboard API is missing entirely', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: undefined,
      configurable: true,
      writable: true,
    })
    const execCommand = vi.fn().mockReturnValue(true)
    document.execCommand = execCommand as unknown as typeof document.execCommand
    await expect(copyText('text')).resolves.toBe(true)
    expect(execCommand).toHaveBeenCalledWith('copy')
  })

  it('answers false — never throws — when every path fails', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: undefined,
      configurable: true,
      writable: true,
    })
    // No execCommand at all (typeof check fails)…
    document.execCommand = undefined as unknown as typeof document.execCommand
    await expect(copyText('text')).resolves.toBe(false)
    // …and an execCommand that throws (a SecurityError in some webviews).
    document.execCommand = () => {
      throw new DOMException('blocked', 'SecurityError')
    }
    await expect(copyText('text')).resolves.toBe(false)
  })
})

describe('useCopyFeedback', () => {
  it('flips to "Copied" and reverts after the caller\'s delay (the settings window runs PRJ-008\'s 1.5 s)', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
      writable: true,
    })
    vi.useFakeTimers()
    try {
      const { text, copy } = mountFeedback(1500)
      const run = copy('snippet')
      await vi.advanceTimersByTimeAsync(0)
      await run
      expect(text()).toBe('Copied')

      // Just inside the window the feedback still shows…
      vi.advanceTimersByTime(1499)
      expect(text()).toBe('Copied')
      // …and one millisecond later it has reverted (the scheduler's
      // microtask flush rides nextTick, the AppErrorAlert idiom).
      vi.advanceTimersByTime(1)
      await nextTick()
      expect(text()).toBe('Copy')
    } finally {
      vi.useRealTimers()
    }
  })

  it('flips to "Copy failed" when the copy fails, and reverts the same way', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: undefined,
      configurable: true,
      writable: true,
    })
    document.execCommand = undefined as unknown as typeof document.execCommand
    vi.useFakeTimers()
    try {
      const { text, copy } = mountFeedback(1500)
      const run = copy('snippet')
      await vi.advanceTimersByTimeAsync(0)
      await run
      expect(text()).toBe('Copy failed')

      vi.advanceTimersByTime(1500)
      await nextTick()
      expect(text()).toBe('Copy')
    } finally {
      vi.useRealTimers()
    }
  })

  it('a repeated copy resets the timer — the newest copy gets its full window', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
      writable: true,
    })
    vi.useFakeTimers()
    try {
      const { text, copy } = mountFeedback(1500)
      const first = copy('one')
      await vi.advanceTimersByTimeAsync(0)
      await first
      // The second copy lands before the first's window closes…
      vi.advanceTimersByTime(1000)
      const second = copy('two')
      await vi.advanceTimersByTimeAsync(0)
      await second

      vi.advanceTimersByTime(1000)
      // …so at first-copy + 2000 ms (500 ms past its own window) the
      // feedback is still the second copy's.
      expect(text()).toBe('Copied')

      vi.advanceTimersByTime(500)
      await nextTick()
      expect(text()).toBe('Copy')
    } finally {
      vi.useRealTimers()
    }
  })
})
