// The fire-and-forget seam's spec (T-493, D-435): the seam's whole
// observable contract is what a rejected or resolved promise leaves
// OUTSIDE the helper — the console.error line (once, with the fixed
// class-only message and the reason as the structured second
// argument, the events.ts posture) and the absence of an unhandled
// rejection at the process level. This is a HELPER-level pin: the
// migrated sites' whole behavioral change is "the rejection reaches
// this helper", so the pin proves the posture they bought; the
// site-level census rides the D-435 grep oracles, not a per-site
// test. The process-level pin is falsifiable both ways — provided
// the observation window reaches Node's checkpoint: the emission
// happens only at the event-loop boundary (after the tick's
// microtask queue drains), so the pin crosses one MACROTASK turn
// (`setTimeout` 0) before asserting; microtask drains alone never
// reach it. Break the helper's catch and the spy assertions fail AND
// the pin's probe observes the emission; restore it and both go
// quiet.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireAndForget } from './fire-and-forget'

/** Two microtask turns: enough for the rejection to settle and the
 * handler to run. */
const drain = async (): Promise<void> => {
  await Promise.resolve()
  await Promise.resolve()
}

/** One macrotask turn: hands control back to the event loop, where
 * Node's unhandled-rejection checkpoint lives. */
const drainEventLoop = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

afterEach(() => {
  vi.restoreAllMocks()
})

describe('fireAndForget (T-493, D-435)', () => {
  it('logs a rejected promise once — the fixed message plus the reason verbatim', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failure = new Error('the contract-bug rejection')

    fireAndForget(Promise.reject(failure))
    await drain()

    expect(errorSpy).toHaveBeenCalledTimes(1)
    expect(errorSpy).toHaveBeenCalledWith('a fire-and-forget promise rejected', failure)
  })

  it('passes a non-Error reason through as the structured argument, not interpolated', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const reason = 'a wire-envelope string rejection'

    fireAndForget(Promise.reject(reason))
    await drain()

    expect(errorSpy).toHaveBeenCalledTimes(1)
    expect(errorSpy).toHaveBeenCalledWith('a fire-and-forget promise rejected', reason)
  })

  it('logs nothing for a resolving promise', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    fireAndForget(Promise.resolve(42))
    await drain()

    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('lets no rejection escape as an unhandled rejection (the helper-level pin)', async () => {
    // The Node process object as Vitest exposes it (the app tsconfig
    // carries no Node types; the pin needs only the unhandledRejection
    // pair — validated, not asserted).
    type RejectionProbe = {
      on(name: 'unhandledRejection', listener: (reason: unknown) => void): void
      off(name: 'unhandledRejection', listener: (reason: unknown) => void): void
    }
    const proc = (globalThis as unknown as { process?: RejectionProbe }).process
    if (proc === undefined) {
      throw new Error('the unhandledRejection probe is unavailable in this environment')
    }
    const unhandled = vi.fn()
    proc.on('unhandledRejection', unhandled)
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      fireAndForget(Promise.reject(new Error('the contract-bug rejection')))
      await drain()
      // The observation window must reach Node's checkpoint: the
      // emission (if the helper were broken) fires at the event-loop
      // boundary, beyond every chain of microtask drains — so the pin
      // crosses one macrotask turn before asserting (a microtask-only
      // window never observes it, and the pin would prove nothing).
      await drainEventLoop()

      expect(unhandled).not.toHaveBeenCalled()
      expect(errorSpy).toHaveBeenCalledTimes(1)
    } finally {
      proc.off('unhandledRejection', unhandled)
    }
  })
})
