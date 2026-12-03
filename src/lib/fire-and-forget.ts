// The unified fire-and-forget seam (T-493, D-435): one rejection
// handler for the app's intentionally-unobserved promises. The bare
// `void promise` discard it replaces sent a contract-bug rejection
// (a mapper throw outside any try) into an unhandled rejection — a
// console-only straggler with no single point to volume or evolve;
// now every such rejection lands on this one `console.error` line.
//
// EAGER signature (the D-435 reading 1): the caller creates the
// promise (`fireAndForget(load())`), this helper attaches the
// rejection handler synchronously in the same tick — no
// unhandled-rejection window exists (a rejection is reported
// unhandled only after the current microtask checkpoint drains
// without a handler). Passing an uncalled thunk is a type error.
//
// Class-only diagnostics (rule 8, the D-435 reading 2): the message
// is fixed — no site data, no user content, nothing interpolated;
// the reason rides as the console's structured second argument, the
// events.ts posture. The class-only guarantee covers THIS message;
// the reason's content is the producer's rule-8 responsibility
// (nothing in the tree enforces producer-side class-only errors,
// and hiding the reason would make contract bugs undebuggable). A
// resolved promise logs nothing; the helper keeps
// no state and adds no UI surface (T-434 owns the error surfaces).
//
// The ruling for NEW sites (scoped — see D-435 and D-464 for the
// full records): every fire-and-forget promise in the production
// layer (.ts and .vue alike — the .vue sweep is D-464) goes through
// this helper; a bare `void promise` discard there is a review
// finding and, in the .vue layer, a lint error (the
// eunomia/vue-void-discard eslint gate). The exception class — a
// site with its OWN failure disposition (a site-specific log tag, a
// `.then` bookkeeping chain, a recorded deliberate silence) keeps
// its explicit `.catch`, justified in the site's comment (the
// events.ts pair: stopListening's per-site tag is the recorded
// round-1 P3-5 fix; the subscription chain's `.then` bookkeeping is
// not a bare discard).

/**
 * Observes an intentionally-unawaited promise so a rejection cannot
 * escape as an unhandled rejection: the reason is logged once,
 * through `console.error`, with a fixed class-only message.
 */
export function fireAndForget(promise: Promise<unknown>): void {
  promise.catch((reason: unknown) => {
    console.error('a fire-and-forget promise rejected', reason)
  })
}
