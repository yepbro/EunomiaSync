// The clipboard copy helper and its feedback state (T-160, the M5
// extraction of the 2026-11-26 architecture review): the copy
// machinery moved out of AppErrorAlert.vue so every copy button in
// the app shares one implementation — AppErrorAlert is the first
// consumer (its behavior is unchanged: same states, same fallback
// path, its own 2.5 s revert), the "Project settings" window's copy
// buttons the second (PRJ-008's 1.5 s). The revert delay is a
// parameter on purpose: each caller states its own spec number
// (UI-011's envelope copy vs PRJ-008's "Copied" / "Copy failed").
//
// `copyText` carries AppErrorAlert's original strategy verbatim: the
// async clipboard API first, with the `execCommand` textarea fallback
// for webviews/contexts without it (no clipboard plugin dependency);
// every failure arm resolves `false` — a failed copy must land in the
// 'failed' feedback state, never escape the click handler as an
// unhandled rejection.
import { onUnmounted, ref, type Ref } from 'vue'

/** The copy button's feedback state; reverts to 'idle' after a delay. */
export type CopyState = 'idle' | 'copied' | 'failed'

/** The pre-smartphone copy path: a hidden selected textarea + execCommand. */
function legacyCopy(text: string): boolean {
  if (typeof document.execCommand !== 'function') return false
  const focusedBefore = document.activeElement
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  try {
    return document.execCommand('copy')
  } finally {
    // Never leak the textarea (execCommand may throw), and put focus
    // back where the user came from (select() moved it).
    area.remove()
    if (focusedBefore instanceof HTMLElement) focusedBefore.focus()
  }
}

/**
 * Puts `text` on the clipboard; false when every path failed. The
 * clipboard API is feature-detected per call: a webview may expose it
 * and still reject (permissions, insecure context) — the rejection
 * falls through to the legacy path, and execCommand's own throw (a
 * SecurityError in some webviews) resolves false like any other miss.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator?.clipboard?.writeText !== undefined) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fall through to the legacy path.
  }
  try {
    return legacyCopy(text)
  } catch {
    return false
  }
}

/**
 * One copy button's feedback: `copy(text)` runs `copyText`, flips the
 * state to 'copied'/'failed', and reverts to 'idle' after
 * `revertAfterMs` — a repeated copy resets the running timer, so the
 * newest copy always gets its full feedback window. The timer is
 * cleared on unmount (a state set after teardown would be a stray
 * timer write into a dead component scope). Call inside a component
 * setup.
 */
export function useCopyFeedback(revertAfterMs: number): {
  readonly state: Readonly<Ref<CopyState>>
  readonly copy: (text: string) => Promise<void>
} {
  const state = ref<CopyState>('idle')
  let revertTimer: ReturnType<typeof setTimeout> | undefined

  async function copy(text: string): Promise<void> {
    state.value = (await copyText(text)) ? 'copied' : 'failed'
    clearTimeout(revertTimer)
    revertTimer = setTimeout(() => {
      state.value = 'idle'
    }, revertAfterMs)
  }

  onUnmounted(() => clearTimeout(revertTimer))

  return { state, copy }
}
