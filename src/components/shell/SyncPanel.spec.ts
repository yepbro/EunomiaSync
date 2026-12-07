// The sync panel's spec (T-199): the live panel's own battery over the
// REAL mock IPC (the vitest backend — VITE_IPC_MOCK=1 in
// vite.config.ts's test.env), joined with the UI-022 motion battery
// the file has carried since the T-363 skeleton.
//
// Three batteries:
//
// 1. THE FACTS (MAIN-024/026/027): the honest-absence gate (nothing
//    renders before the store's load settles — a "no projects" pill
//    or a stamp before any read would claim facts nobody served,
//    D-339 reading 3), the counter's lockstep with the world's dirty
//    set through the catalog's THREE plural forms (0 | 1 | n —
//    MAIN-026's singular/plural wording; the badge renders the same
//    locale-formatted number the words interpolate — reading 7,
//    T-437's T-181 chip parity), the stamp rendering the store's
//    display form (mapped through src/date — the wiring pin; the
//    form's own contract is date/index.spec's and mappers.spec's),
//    and the partial arm: "Last attempt: partial" REPLACES the stamp
//    in the one slot (§9.4 phase 4 step 4; D-339 reading 1's XOR).
// 2. THE RUN (MAIN-030, §9.4 phase 4): the button RESTS while a run
//    is live and the rest lifts on every exit (the optimistic flip
//    is the store's; the panel's pin is the wiring) — SINCE T-433
//    (D-437) the rest is the ANNOUNCED state (`aria-disabled` + the
//    dim class), never the native disable: the `disabled` property
//    staying false is the focusability oracle (HTML bars a disabled
//    control from focus — the browser drops the keyboard user's
//    position to body; happy-dom does not simulate the move, so the
//    fact is read where the platform defines it), and the
//    acceptance pin is the CLICK-THROUGH (T-201, D-351): a second
//    start attempted through the button — the user gesture landing
//    on the resting control — is dropped by the click guard and
//    delivers no second `sync_run`
//    command; a completed run
//    re-derives the counter through the store's own post-run read
//    (T-452/D-402 — the store's completed arm fires the columns read;
//    the dirty set follows the world, D-339 reading 5's reload
//    re-homed; the mock's after-sync pass clears the rows' flags, the
//    read is what makes the pill match), a success moves the stamp in and a
//    partial attempt moves it never (the mock's MAIN-027 mirror),
//    a refused run presents its §7.10 envelope in the panel's error
//    region and lifts the rest (reading 4), and a failed status
//    read presents ITS envelope with the load context key while the
//    facts stay hidden (reading 3).
// 3. THE PINNED LAYOUT (MAIN-025, source pins): the syncbar is
//    `flex: none` in the `.app` column whose matrix region scrolls
//    between the fixed rows — the button visible at any scroll
//    position and window size. The rule lives in the shipped
//    stylesheets, so the pins read them from disk (the theme.spec.ts
//    readFileSync pattern: the stylesheet IS the artifact the webview
//    renders); the dynamic proof is §15's E2E row, not a component
//    test with no layout engine.
// 4. THE EMPTY-BUILD CONFIRMATION (T-202, D-25, §9.4 phase 1 step 6):
//    the `needsConfirmation` answer opens the shared renderer's ask
//    with the projects named; the confirm re-call rides `true` through
//    the panel's ONE entry; Cancel and Esc decline — no second call.
//    Both run surfaces start the flow (the button here, the Unsynced
//    changes dialog's start at the block's end).
//
// The run tests stage the whole world explicitly (the store.spec
// cleanVerdicts posture): the fixture generator seeds mixed §5.7
// markings and D-25/phase-3 flags by design, so a test that asserts a
// specific run outcome must OWN the verdict set, not diff against a
// hidden baseline. The mock's `syncRun` answers through its own
// flag guard and phase arms, so the refusal and the gate arms run
// against the same code the app runs.
//
// UI-022 motion battery (unchanged since T-363, harness adapted): the
// sync spinner's animation is turned off when the OS "reduce motion"
// setting is on (spec §7.11 UI-022; the MAIN-030 spinner note). The
// enforcement itself is stylesheet-only — motion.css's universal
// `@media (prefers-reduced-motion: reduce)` gate and sync-summary.css's
// spinner-local reduced rule, both landed with T-363/T-367 — and the
// reading behind that shape is D-257: no component or composable
// knows the setting, so this spec mounts the real SyncPanel and reads
// computed styles with the OS state emulated.
//
// The stylesheets are asserted as shipped (the theme.spec.ts style:
// the stylesheet IS the artifact the webview renders); they are read
// from disk with node:fs and injected in main.css cascade order
// (motion.css before sync-summary.css — src/assets/main.css imports
// them at lines 61/99), because vitest stubs CSS imports. The border
// assertions need the theme's custom properties; a fixture `:root`
// provides two stand-in values — the contract is the accent→line flip
// (the static uniform ring), not the palette.
//
// Emulation: happy-dom's own device setting
// (`window.happyDOM.settings.device.prefersReducedMotion`), verified
// against the installed happy-dom 21.0.4 sources — MediaQueryItem.js:219-220
// reads it for matchMedia, CSSComputedStyle.js:298-304 consults it when
// evaluating `@media` rules during computed-style resolution, and the
// default is 'no-preference' (DefaultBrowserSettings.js:52). A
// hand-mocked matchMedia (the theme.spec.ts stub) would satisfy JS
// listeners but not stylesheet evaluation, so it cannot drive these
// assertions. Three engine quirks shape the oracles (probe runs pinned
// each against 21.0.4): the computed animation shorthand getter returns
// the authored cascade while shorthand-authored declarations do not
// expand into the longhand getters (state claims read `cs.animation`,
// the gate's caps read the longhand getters the gate authors itself);
// the `@media` membership is resolved per element at its first
// getComputedStyle and cached until invalidation (so each OS state is
// asserted on a fresh mount with the setting flipped BEFORE the first
// computation — never a same-element flip); and computed styles resolve
// only for connected elements (CSSComputedStyle.js:48), hence
// `attachTo: document.body`. A fourth, latent divergence is recorded
// but not exercised: MediaQueryList.js:59-62 ANDs a comma-separated
// prelude where a browser ORs it — the exact-prelude pin below keeps
// any such drift red. Pseudo-elements do not compute in
// happy-dom, so the pseudo coverage of the gate (the caret-btn::before
// transition is the app's other animation, D-257's inventory) is pinned
// at source level below.
//
// @ts-expect-error node builtins are outside the src tsconfig project —
// the theme.spec.ts preamble applies (vitest runs in Node, so the
// import resolves; the cue to remove the directive when node types are
// added).
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import SyncPanel from './SyncPanel.vue'
import UnsyncedChangesDialog from '../sync/UnsyncedChangesDialog.vue'
import SyncSummaryDialog from '../sync/SyncSummaryDialog.vue'
import { i18n } from '../../i18n'
import { ipc } from '../../ipc'
import { formatDateTime } from '../../date'
import { mockAppError } from '../../ipc/mock/errors'
import { mockState, resetMockState, type MockProjectRow } from '../../ipc/mock/state'
import { busEvent, createEventBus } from '../../ipc/mock/events'
import type { FixtureProfile } from '../../ipc/fixtures/generator'
import type {
  SyncCancelOutcomeWire,
  SyncProgressEventWire,
  SyncRunOutcomeWire,
  SyncRunSummaryWire,
} from '../../ipc/contract'
import { useSyncStore } from '../../stores/sync/store'

const readSource = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8')

const motionCss = readSource('../../styles/motion.css')
const syncSummaryCss = readSource('../sync/sync-summary.css')
const syncPanelCss = readSource('./sync-panel.css')
const baseCss = readSource('../../styles/base.css')
const matrixFrameCss = readSource('./matrix-frame.css')
// The shipped route: without these imports the stylesheets above never
// reach the webview — the route itself is pinned in the source-pin
// section (the theme.spec.ts import-pin pattern, review P1-1).
const mainCss = readSource('../../assets/main.css')

/** Stand-in theme tokens: the contract is the flip, not the palette. */
const TOKEN_FIXTURE = ':root { --accent: #0a6cff; --line: #9aa3ad }'

/** A small pinned world: 3 projects (the last archived), a few rows. */
const PROFILE: FixtureProfile = {
  seed: 41,
  projects: 3,
  instructions: 4,
  headings: 1,
  assignments: 4,
  archivedProjects: 1,
  variantsPerInstruction: 1,
  exclusions: 1,
}

// ---------------------------------------------------------------------------
// World staging: the tests own the whole verdict set (the store.spec
// cleanVerdicts posture — no hidden baseline).
// ---------------------------------------------------------------------------

/** The mock's active rows, in `sort_order` — the run's order. */
function activeRows(): MockProjectRow[] {
  return mockState()
    .projects.filter((row) => row.state === 'active')
    .sort((a, b) => a.sortOrder - b.sortOrder)
}

/** Every active row writable: no skip, no gate, no phase-3 refusal. */
function stageWritable(): void {
  for (const row of activeRows()) {
    row.available = true
    row.unavailableReason = null
    row.targetMatchesBuild = false
    row.emptyBuildOverNonEmptyFile = false
    row.writeFails = false
  }
}

/** Exactly the first `count` active rows dirty, none else. */
function stageDirty(count: number): void {
  const rows = activeRows()
  rows.forEach((row, index) => {
    row.dirty = index < count
  })
}

/** A Serialize-shape run summary for the stand-in's one-run memory. */
function wireSummaryFor(
  overrides: Partial<SyncRunSummaryWire> & Pick<SyncRunSummaryWire, 'run_id' | 'verdict'>,
): SyncRunSummaryWire {
  return {
    started_at: '2026-11-17T12:00:00.000Z',
    finished_at: '2026-11-17T12:00:09.000Z',
    projects_total: 0,
    projects_written: 0,
    projects_unchanged: 0,
    projects_skipped: 0,
    projects_failed: 0,
    details: null,
    projects: [],
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// Harness: a fresh Pinia and world per test, the panel attached to the
// document (the motion battery's computed styles need a connected
// element — happy-dom returns an empty manager otherwise).
// ---------------------------------------------------------------------------

const injected: HTMLStyleElement[] = []
const mounted: VueWrapper[] = []

beforeAll(() => {
  for (const css of [TOKEN_FIXTURE, motionCss, syncSummaryCss]) {
    const style = document.createElement('style')
    style.textContent = css
    document.head.append(style)
    injected.push(style)
  }
})

beforeEach(() => {
  resetMockState(PROFILE)
})

afterEach(() => {
  // The file-level default: one test's OS state must not leak into the
  // next test's first computation.
  const emulated = (
    window as unknown as {
      happyDOM?: { settings?: { device?: { prefersReducedMotion?: unknown } } }
    }
  ).happyDOM?.settings?.device
  if (emulated && typeof emulated.prefersReducedMotion === 'string') {
    emulated.prefersReducedMotion = 'no-preference'
  }
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  vi.restoreAllMocks()
})

afterAll(() => {
  for (const style of injected.splice(0)) style.remove()
})

/**
 * Mounts the panel attached to the document and lets its mount load settle.
 * The pinia instance is the test's active one, so a test can reach THE
 * same store instance the panel consumes (`useSyncStore()` after this
 * returns — the progress seam's subscription idiom).
 */
async function mountPanel(): Promise<VueWrapper> {
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(SyncPanel, {
    attachTo: document.body,
    global: { plugins: [pinia, i18n] },
  })
  mounted.push(wrapper)
  await flushPromises()
  return wrapper
}

function elOf(wrapper: VueWrapper, selector: string): HTMLElement {
  const el = wrapper.find(selector).element
  if (!(el instanceof HTMLElement)) throw new Error(`${selector} not rendered`)
  return el
}

function counterTextOf(wrapper: VueWrapper): string {
  return wrapper.find('.sync-counter').text()
}

function runButtonOf(wrapper: VueWrapper) {
  return wrapper.find('.syncbar button[type="button"].btn-primary')
}

// ---------------------------------------------------------------------------
// 1. The facts (MAIN-024/026/027)
// ---------------------------------------------------------------------------

describe('SyncPanel facts (MAIN-024/026/027)', () => {
  it('keeps the facts hidden until the load settles (honest absence, reading 3)', async () => {
    // Mount WITHOUT letting the load settle: no stamp, no counter —
    // neither a "no projects" pill nor a stamp may claim a fact
    // nobody has served yet.
    const wrapper = mount(SyncPanel, {
      attachTo: document.body,
      global: { plugins: [createPinia(), i18n] },
    })
    mounted.push(wrapper)
    expect(wrapper.find('.sync-last').exists()).toBe(false)
    expect(wrapper.find('.sync-counter').exists()).toBe(false)
    await flushPromises()
    // The settled fresh world HAS a counter fact (zero dirty) — but
    // still no stamp (no successful sync ever ran).
    expect(wrapper.find('.sync-counter').exists()).toBe(true)
    expect(wrapper.find('.sync-last').exists()).toBe(false)
  })

  it('counter: 2 dirty projects — plural words and the badge beside them', async () => {
    stageDirty(2)
    const wrapper = await mountPanel()
    expect(counterTextOf(wrapper)).toContain('2 projects with unsynced changes')
    // The badge is the decorative number (reading 7) in the locale's
    // form — at these small counts the same digits; the words beside
    // it carry the information.
    expect(wrapper.find('.sync-counter .badge').text()).toBe('2')
  })

  it('counter: 1 dirty project — the singular form', async () => {
    stageDirty(1)
    const wrapper = await mountPanel()
    expect(counterTextOf(wrapper)).toContain('1 project with unsynced changes')
    expect(counterTextOf(wrapper)).not.toContain('projects with unsynced changes')
    expect(wrapper.find('.sync-counter .badge').text()).toBe('1')
  })

  it('counter: 0 dirty — the zero form, no numeral in the words', async () => {
    stageDirty(0)
    const wrapper = await mountPanel()
    expect(counterTextOf(wrapper)).toContain('no projects with unsynced changes')
    expect(wrapper.find('.sync-counter .badge').text()).toBe('0')
  })

  it('counter: the badge renders the LOCALE-formatted number — the same n() the words use (T-437)', async () => {
    // A 4+ digit world: the raw number ('1234') and its locale form
    // ('1,234') differ — the falsifiable arm, the T-181 chip pin's
    // shape (AppToolbar.spec's 1234 arm). The staged world rides the
    // REAL load path (resetMockState + stageDirty — the bigger-profile
    // per-test reset the gate test uses), so the store's own count
    // feeds the badge.
    resetMockState({ ...PROFILE, projects: 1235, archivedProjects: 1 })
    stageDirty(1234)
    const wrapper = await mountPanel()
    expect(wrapper.find('.sync-counter .badge').text()).toBe('1,234')
    // The words interpolate the same n(): the plural form carries the
    // locale-formatted count, so the badge and the words cannot
    // disagree at 4+ digits (the chip parity).
    expect(counterTextOf(wrapper)).toContain('1,234 projects with unsynced changes')
  })

  it('stamp: the store display form with the zone, not the raw instant', async () => {
    // The wiring pin: the slot renders the store's DISPLAY form. The
    // form's own contract (local time + zone, UI-020) is pinned by
    // date/index.spec and mappers.spec — here a mutant rendering the
    // raw ISO (or the label alone, or nothing) must go red.
    mockState().lastSyncSuccessAt = '2026-11-19T11:32:22.123Z'
    const wrapper = await mountPanel()
    const stamp = wrapper.find('.sync-last strong')
    expect(stamp.text()).toBe(formatDateTime('2026-11-19T11:32:22.123Z'))
  })

  it('stamp: the parity pair names the composed line (D-492)', async () => {
    // The syncbar's status text is bare block text otherwise — empty
    // nodes on the WebKitGTK bridge (D-485 fact 3). The slot's
    // visually-hidden span carries the composed line (label + space +
    // display form) as the block's name; the visible label and stamp
    // are aria-hidden twins carrying the same strings, so a healthy
    // engine reads the line exactly once.
    mockState().lastSyncSuccessAt = '2026-11-19T11:32:22.123Z'
    const wrapper = await mountPanel()
    const slot = wrapper.find('.sync-last')
    expect(slot.get('.visually-hidden').text()).toBe(
      `Last successful sync: ${formatDateTime('2026-11-19T11:32:22.123Z')}`,
    )
    expect(slot.get('span[aria-hidden="true"]').text()).toBe('Last successful sync:')
    expect(slot.get('strong[aria-hidden="true"]').text()).toBe(
      formatDateTime('2026-11-19T11:32:22.123Z'),
    )
  })

  it('a partial attempt replaces the stamp with the partial note (reading 1 XOR)', async () => {
    // Both facts served at once (the §7.10 status read carries them
    // independently) — the ONE slot shows the partial note only
    // (§9.4 phase 4 step 4).
    mockState().lastSyncSuccessAt = '2026-11-01T09:00:00.000Z'
    mockState().lastSyncRun = {
      summary: wireSummaryFor({ run_id: 'run-p', verdict: 'partial' }),
      errorCode: null,
    }
    const wrapper = await mountPanel()
    expect(wrapper.find('.sync-last').text()).toContain('Last attempt: partial')
    expect(wrapper.find('.sync-last strong').exists()).toBe(false)
    // The parity pair (D-492): the AT-read name span and the
    // aria-hidden twin carry the same settled form.
    const slot = wrapper.find('.sync-last')
    expect(slot.get('.visually-hidden').text()).toBe('Last attempt: partial')
    expect(slot.get('span[aria-hidden="true"]').text()).toBe('Last attempt: partial')
  })
})

// ---------------------------------------------------------------------------
// 2. The run (MAIN-030, §9.4 phase 4)
// ---------------------------------------------------------------------------

describe('SyncPanel run (MAIN-030, §9.4 phase 4)', () => {
  it('the button rests while a run is live — announced, still focusable — and the rest lifts after', async () => {
    // A held `sync_run`: the panel's optimistic resting state is
    // observable mid-flight; releasing completes the run through the
    // store's own folds.
    let release!: (outcome: SyncRunOutcomeWire) => void
    const held = new Promise<SyncRunOutcomeWire>((resolve) => {
      release = resolve
    })
    const real = ipc.commands.syncRun
    ipc.commands.syncRun = () => held
    try {
      const wrapper = await mountPanel()
      const button = runButtonOf(wrapper)
      const el = button.element as HTMLButtonElement
      expect(el.disabled).toBe(false)
      expect(button.attributes('aria-disabled')).toBeUndefined()
      expect(button.classes('sync-run-resting')).toBe(false)
      expect(wrapper.find('.sync-progress').attributes('hidden')).toBeDefined()

      await button.trigger('click')
      // The optimistic flip is synchronous inside the store's run()
      // (before its first await): a second start is not possible
      // (MAIN-030), and the progress region shows (the animation
      // alone — no progress facts ride the held answer). SINCE
      // T-433/D-437 the rest is the ANNOUNCED state, never the native
      // disable: the `disabled` property stays FALSE — the
      // focusability fact per HTML (a disabled control is barred from
      // focus, and the browser drops the focused position to body;
      // happy-dom does not simulate the move, so the focusability
      // oracle is the property/attribute pair where the platform
      // defines it) — while `aria-disabled` announces the state and
      // the dim class renders it.
      expect(el.disabled).toBe(false)
      expect(button.attributes('aria-disabled')).toBe('true')
      expect(button.classes('sync-run-resting')).toBe(true)
      expect(wrapper.find('.sync-progress').attributes('hidden')).toBeUndefined()

      // The progress text's arm (round-1 P3-4): with the store
      // subscribed to a progress source, a folded
      // event renders the "k of N" line
      // (MAIN-030's live region) beside the animation. The production
      // source is the shell's events wiring (T-455).
      const store = useSyncStore()
      const bus = createEventBus<{ 'sync://progress': SyncProgressEventWire }>()
      const progress = busEvent(bus, 'sync://progress')
      store.watchProgress({ onProgress: progress.on })
      progress.emit({ phase: 'write', done: 2, total: 8 })
      await flushPromises()
      expect(wrapper.find('.sync-progress').text()).toContain('2 of 8')
      // The parity pair (D-492): the aria-live region announces through
      // the AT-read name span (bare "k of N" text is empty on the
      // WebKitGTK bridge, D-485 fact 3); the aria-hidden twin carries
      // the same string (the spinner's own aria-hidden span excluded).
      expect(wrapper.find('.sync-progress .visually-hidden').text()).toBe('2 of 8')
      expect(
        wrapper.find('.sync-progress span[aria-hidden="true"]:not(.sync-spinner)').text(),
      ).toBe('2 of 8')

      // The replaced command never ran the mock's body, so the
      // store's post-run read (the completed arm's own columns read,
      // T-452/D-402) must find the world the answer describes — the
      // tests own the world's
      // facts (the cleanVerdicts posture): the run row and the
      // success time land in the stand-in's memory before the
      // read, exactly what the real backend's committed row makes
      // `sync_status` answer.
      const heldSummary = wireSummaryFor({ run_id: 'run-held', verdict: 'success' })
      mockState().lastSyncSuccessAt = heldSummary.finished_at
      mockState().lastSyncRun = { summary: heldSummary, errorCode: null }
      release({ outcome: 'completed', summary: heldSummary })
      await flushPromises()
      // The optimistic flip reconciled: the rest lifted (the
      // property still false, the attribute and the class gone —
      // happy-dom leaves no stale `aria-disabled` behind: Vue removes
      // the attribute on the false/undefined binding).
      expect(el.disabled).toBe(false)
      expect(button.attributes('aria-disabled')).toBeUndefined()
      expect(button.classes('sync-run-resting')).toBe(false)
      expect(wrapper.find('.sync-progress').attributes('hidden')).toBeDefined()
      // The completed answer's folds are visible: the success verdict
      // moved the stamp in (the summary's finished_at, MAIN-027's
      // rule at the panel level), and the post-run read confirms it —
      // the stamp survives the read (the read is the truth, and
      // here the truth agrees with the fold).
      expect(wrapper.find('.sync-last strong').exists()).toBe(true)
      expect(wrapper.find('.sync-last strong').text()).toBe(
        formatDateTime(heldSummary.finished_at as string),
      )
    } finally {
      ipc.commands.syncRun = real
    }
  })

  it('a second start from the UI is not possible: the resting button delivers no second run (MAIN-030)', async () => {
    // The card's acceptance test (T-201), read as a click-through
    // (D-351 reading 1) — SINCE T-433/D-437 through the CODE GUARD:
    // the resting button carries no native disable (the focusability
    // ruling), so the gesture FIRES and the guard is what drops it —
    // the user gesture landing on the resting control sends nothing.
    // The attempt is the real gesture's shape (trigger() fires the
    // click; nothing skips it), and the count is the acceptance
    // WORDING over the guard: a guard-dropping mutant reddens at the
    // count (the store's E_SYNC_RUNNING would answer it — the alert
    // contract below stays the shortcut path's).
    stageWritable()
    let release!: (outcome: SyncRunOutcomeWire) => void
    const held = new Promise<SyncRunOutcomeWire>((resolve) => {
      release = resolve
    })
    const real = ipc.commands.syncRun
    let calls = 0
    ipc.commands.syncRun = () => {
      calls += 1
      return held
    }
    try {
      const wrapper = await mountPanel()
      const button = runButtonOf(wrapper)
      // The first start: THE one command the UI may send.
      await button.trigger('click')
      expect(calls).toBe(1)
      expect((button.element as HTMLButtonElement).disabled).toBe(false)
      expect(button.attributes('aria-disabled')).toBe('true')

      // The second start from the UI: the gesture lands, the guard
      // drops it — no second command leaves, whatever the number of
      // attempts.
      await button.trigger('click')
      await button.trigger('click')
      expect(calls).toBe(1)

      // The live run stands untouched: the region is up (the
      // optimistic flip's world — no progress facts ride the held
      // answer; the production source is the shell's events wiring,
      // T-455).
      expect(wrapper.find('.sync-progress').attributes('hidden')).toBeUndefined()

      // Releasing completes THE one run: the rest lifts on the
      // reconciliation and the stamp folds in — a second, hidden run
      // would have raced both folds.
      const summary = wireSummaryFor({ run_id: 'run-second', verdict: 'success' })
      mockState().lastSyncSuccessAt = summary.finished_at
      mockState().lastSyncRun = { summary, errorCode: null }
      release({ outcome: 'completed', summary })
      await flushPromises()
      expect((button.element as HTMLButtonElement).disabled).toBe(false)
      expect(button.attributes('aria-disabled')).toBeUndefined()
      expect(wrapper.find('.sync-last strong').text()).toBe(
        formatDateTime(summary.finished_at as string),
      )
    } finally {
      ipc.commands.syncRun = real
    }
  })

  it('the keyboard position survives the run: focus stays on the button from the start through the settle (T-433)', async () => {
    // The ruling's own pin (D-437): the button never enters the
    // native disabled state, so the keyboard user's position — the
    // focused button — survives the optimistic flip, the whole run
    // window and the reconciliation. The property pin in the tests
    // above is the focusability oracle (HTML bars a disabled control
    // from focus; the browser moves a focused control's position to
    // body on disable); this test also observes activeElement
    // directly, with the honest platform note: happy-dom KEEPS a
    // focused element focused through a disable (verified by probe —
    // the real browser's move-to-body is NOT simulated here), so the
    // activeElement half documents the intent while the
    // property/attribute pins above are what redden under a
    // disable-restoring mutant.
    stageWritable()
    let release!: (outcome: SyncRunOutcomeWire) => void
    const held = new Promise<SyncRunOutcomeWire>((resolve) => {
      release = resolve
    })
    const real = ipc.commands.syncRun
    ipc.commands.syncRun = () => held
    try {
      const wrapper = await mountPanel()
      const button = runButtonOf(wrapper)
      const el = button.element as HTMLButtonElement
      el.focus()
      expect(document.activeElement).toBe(el)

      await button.trigger('click')
      // Mid-flight: the run is live, the rest announced — and the
      // position is where the user left it.
      expect(el.disabled).toBe(false)
      expect(document.activeElement).toBe(el)

      const summary = wireSummaryFor({ run_id: 'run-focus', verdict: 'aborted' })
      // The `aborted` verdict is deliberate: a phase-4 finish (success/
      // partial/failed) opens the summary window — MAIN-024's own act,
      // and a focus MOVE by design (the dialog takes the focus). This
      // pin isolates the run window itself: an aborted run never
      // reached the finish, so nothing else competes for the focus
      // while the pin reads it.
      mockState().lastSyncSuccessAt = summary.finished_at
      mockState().lastSyncRun = { summary, errorCode: null }
      release({ outcome: 'completed', summary })
      await flushPromises()
      // Returned from in-flight: the focus is still in place, the
      // control focusable again (no attribute, no class).
      expect(document.activeElement).toBe(el)
      expect(el.disabled).toBe(false)
      expect(button.attributes('aria-disabled')).toBeUndefined()
      expect(button.classes('sync-run-resting')).toBe(false)
    } finally {
      ipc.commands.syncRun = real
    }
  })

  it('a completed run re-derives the counter — the pill follows the world (reading 5)', async () => {
    stageWritable()
    stageDirty(2)
    const wrapper = await mountPanel()
    expect(counterTextOf(wrapper)).toContain('2 projects with unsynced changes')

    await runButtonOf(wrapper).trigger('click')
    await flushPromises()

    // The mock's after-sync pass cleared the rows' dirty flags; the
    // store's post-run read (D-402) re-derived the set from the fresh
    // columns. A mutant dropping the refresh leaves the stale "2" — red.
    expect(counterTextOf(wrapper)).toContain('no projects with unsynced changes')
    expect(wrapper.find('.sync-counter .badge').text()).toBe('0')
  })

  it('a successful run moves the last-success stamp in (§9.4 phase 4 step 4)', async () => {
    stageWritable()
    const wrapper = await mountPanel()
    expect(wrapper.find('.sync-last').exists()).toBe(false)

    await runButtonOf(wrapper).trigger('click')
    await flushPromises()

    const stamp = wrapper.find('.sync-last strong')
    expect(stamp.exists()).toBe(true)
    // The run answer's own fold (MAIN-027: only a success moves the
    // derived time), rendered in the store's display form.
    const served = mockState().lastSyncSuccessAt
    expect(served).not.toBeNull()
    expect(stamp.text()).toBe(formatDateTime(served as string))
  })

  it('a partial attempt shows the note and the stamp stays absent', async () => {
    stageWritable()
    stageDirty(2)
    activeRows()[0].writeFails = true
    const wrapper = await mountPanel()

    await runButtonOf(wrapper).trigger('click')
    await flushPromises()

    // One failed row over one written one: the §9.4 verdict is
    // partial — the derived time moves never, the note shows.
    expect(wrapper.find('.sync-last').text()).toContain('Last attempt: partial')
    expect(wrapper.find('.sync-last strong').exists()).toBe(false)
    // partial IS a §9.4 phase-4 finish (step 3): the summary opens
    // (MAIN-024) — a mutant narrowing SUMMARY_VERDICTS to 'success'
    // leaves this red.
    expect(wrapper.findComponent(SyncSummaryDialog).exists()).toBe(true)
  })

  it('a failed run (every write refused) is a finish too: the summary opens', async () => {
    // §9.4 phase 4 step 3's third arm: no project written or left
    // unchanged — the run still REACHED the finish, so MAIN-024's
    // summary opens (the badge renders the honest failed word,
    // D-357 reading 2).
    stageWritable()
    stageDirty(2)
    for (const row of activeRows()) row.writeFails = true
    const wrapper = await mountPanel()

    await runButtonOf(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.findComponent(SyncSummaryDialog).exists()).toBe(true)
    expect(wrapper.find('.ss-run-badge').text()).toBe('failed')
  })

  it('a refused run presents its envelope and frees the button (reading 4)', async () => {
    // A refusal that is NOT the another-run-is-live envelope: the
    // store's undo arm — nothing is live, the optimistic flip
    // reconciles, the refusal presents.
    const real = ipc.commands.syncRun
    ipc.commands.syncRun = async () => {
      throw mockAppError('E_DB_LOCKED', 'errors.db_locked')
    }
    try {
      const wrapper = await mountPanel()
      await runButtonOf(wrapper).trigger('click')
      await flushPromises()

      const alert = wrapper.find('.sync-panel-error .app-error')
      expect(alert.exists()).toBe(true)
      expect(alert.text()).toContain('The database is busy')
      // The run context key renders as the alert's lead-in line.
      expect(alert.text()).toContain('Running the sync')
      // The undo arm: the rest lifts — a wedged announced state would
      // be the louder lie (the attribute, not the property — the
      // property never moved; the attribute is what reconciles).
      expect((runButtonOf(wrapper).element as HTMLButtonElement).disabled).toBe(false)
      expect(runButtonOf(wrapper).attributes('aria-disabled')).toBeUndefined()

      // The next attempt clears the refusal and completes.
      ipc.commands.syncRun = real
      stageWritable()
      await runButtonOf(wrapper).trigger('click')
      await flushPromises()
      expect(wrapper.find('.sync-panel-error').exists()).toBe(false)
    } finally {
      ipc.commands.syncRun = real
    }
  })

  it('an E_SYNC_RUNNING refusal keeps the live state: another run holds the flag', async () => {
    // The store's contract (T-155): this refusal means ANOTHER run is
    // live — the optimistic guess was accidentally right, so the live
    // state stays up (the rest is announced with `aria-disabled`, the
    // control stays focusable — NFR-019/D-437), while the refusal
    // still tells the user why nothing started.
    const real = ipc.commands.syncRun
    ipc.commands.syncRun = async () => {
      throw mockAppError('E_SYNC_RUNNING', 'errors.sync_running')
    }
    try {
      const wrapper = await mountPanel()
      await runButtonOf(wrapper).trigger('click')
      await flushPromises()

      const alert = wrapper.find('.sync-panel-error .app-error')
      expect(alert.exists()).toBe(true)
      expect(alert.text()).toContain('A sync is already running')
      // The live state stays up: the rest is announced, the control
      // stays focusable (the property never moves — the ruling).
      expect((runButtonOf(wrapper).element as HTMLButtonElement).disabled).toBe(false)
      expect(runButtonOf(wrapper).attributes('aria-disabled')).toBe('true')
    } finally {
      ipc.commands.syncRun = real
    }
  })

  it('the already-running alert clears when the run it described completes (round-1 P3-5)', async () => {
    // Run A held; the shortcut's seam (the exposed run — the panel is
    // the only run starter) attempts run B mid-flight: the refusal
    // informs and the live state stays up. When A completes, the ok
    // outcome IS the end of the run B's alert described — the alert
    // must not outlive it.
    stageWritable()
    let release!: (outcome: SyncRunOutcomeWire) => void
    const held = new Promise<SyncRunOutcomeWire>((resolve) => {
      release = resolve
    })
    const real = ipc.commands.syncRun
    let calls = 0
    ipc.commands.syncRun = () => {
      calls += 1
      if (calls === 1) return held
      return Promise.reject(mockAppError('E_SYNC_RUNNING', 'errors.sync_running'))
    }
    try {
      const wrapper = await mountPanel()
      await runButtonOf(wrapper).trigger('click')
      await (wrapper.vm as unknown as { run: () => Promise<unknown> }).run()
      await flushPromises()
      expect(wrapper.find('.sync-panel-error .app-error').exists()).toBe(true)
      expect((runButtonOf(wrapper).element as HTMLButtonElement).disabled).toBe(false)
      expect(runButtonOf(wrapper).attributes('aria-disabled')).toBe('true')

      const summary = wireSummaryFor({ run_id: 'run-a', verdict: 'success' })
      mockState().lastSyncSuccessAt = summary.finished_at
      mockState().lastSyncRun = { summary, errorCode: null }
      release({ outcome: 'completed', summary })
      await flushPromises()
      expect(wrapper.find('.sync-panel-error').exists()).toBe(false)
      expect((runButtonOf(wrapper).element as HTMLButtonElement).disabled).toBe(false)
      expect(runButtonOf(wrapper).attributes('aria-disabled')).toBeUndefined()
      expect(wrapper.find('.sync-last strong').exists()).toBe(true)
    } finally {
      ipc.commands.syncRun = real
    }
  })

  it('a failed projects read hides the pill instead of claiming zero (round-1 P3-6)', async () => {
    // The join stood down (the folded set is empty on a cold start —
    // the count is NOT a served fact): the pill must not render
    // "no projects with unsynced changes". The status facts are
    // independent of the join — the stamp still shows.
    mockState().lastSyncSuccessAt = '2026-11-19T11:32:22.123Z'
    const real = ipc.commands.projectsList
    ipc.commands.projectsList = async () => {
      throw mockAppError('E_DB_LOCKED', 'errors.db_locked')
    }
    try {
      const wrapper = await mountPanel()
      expect(wrapper.find('.sync-last strong').text()).toBe(
        formatDateTime('2026-11-19T11:32:22.123Z'),
      )
      expect(wrapper.find('.sync-counter').exists()).toBe(false)
    } finally {
      ipc.commands.projectsList = real
    }
  })

  it('a newer load failure outranks a standing run refusal (round-2 P3-3)', async () => {
    // The refusal is set; then ANOTHER consumer's load — the About
    // card's mount line is the recorded precedent — settles after it
    // and FAILS: its envelope is the newest fact and the strip flips
    // to it (reading 4's "more recent" premise restored).
    const realRun = ipc.commands.syncRun
    const realStatus = ipc.commands.syncStatus
    ipc.commands.syncRun = async () => {
      throw mockAppError('E_DB_LOCKED', 'errors.db_locked')
    }
    try {
      const wrapper = await mountPanel()
      await runButtonOf(wrapper).trigger('click')
      await flushPromises()
      expect(wrapper.find('.sync-panel-error .app-error').text()).toContain('Running the sync')

      ipc.commands.syncRun = realRun
      ipc.commands.syncStatus = async () => {
        throw mockAppError('E_DB_LOCKED', 'errors.db_locked')
      }
      await useSyncStore().load()
      await flushPromises()
      expect(wrapper.find('.sync-panel-error .app-error').text()).toContain(
        'Loading the sync status',
      )
    } finally {
      ipc.commands.syncRun = realRun
      ipc.commands.syncStatus = realStatus
    }
  })

  it('a failed status read presents ITS envelope and hides the facts (reading 3)', async () => {
    const real = ipc.commands.syncStatus
    ipc.commands.syncStatus = async () => {
      throw mockAppError('E_DB_LOCKED', 'errors.db_locked')
    }
    try {
      const wrapper = await mountPanel()
      const alert = wrapper.find('.sync-panel-error .app-error')
      expect(alert.exists()).toBe(true)
      expect(alert.text()).toContain('The database is busy')
      // The load context key renders as the alert's lead-in line.
      expect(alert.text()).toContain('Loading the sync status')
      // The facts stay hidden — no zero-claim pill, no stamp.
      expect(wrapper.find('.sync-counter').exists()).toBe(false)
      expect(wrapper.find('.sync-last').exists()).toBe(false)
      // The run entry itself stays available.
      expect(runButtonOf(wrapper).exists()).toBe(true)
    } finally {
      ipc.commands.syncStatus = real
    }
  })
})

// ---------------------------------------------------------------------------
// 2b. The Unsynced changes dialog (T-200, MAIN-026): the pill's click,
// the window's run start through the panel's ONE entry, the mid-run
// posture. The window's own battery (rows, empty state, the live set)
// lives in UnsyncedChangesDialog.spec.ts.
// ---------------------------------------------------------------------------

describe('SyncPanel: the Unsynced changes dialog (T-200, MAIN-026)', () => {
  it('the pill click opens the live dialog; Close closes it', async () => {
    stageDirty(1)
    const wrapper = await mountPanel()
    await wrapper.find('.sync-counter').trigger('click')
    // The fetch burst settles: the flush is what turns the store's
    // rows + preview reads into rendered rows.
    await flushPromises()
    // The window is mounted (only while open) with the mock-up's
    // pending title, and the row renders the project + target file.
    const dialog = wrapper.findComponent(UnsyncedChangesDialog)
    expect(dialog.exists()).toBe(true)
    const title = wrapper.findAll('h2').find((h2) => h2.text() === 'Unsynced changes')
    expect(title).toBeDefined()
    const world = activeRows()
    expect(
      wrapper.findAll('tbody tr').map((row) => ({
        project: row.get('.ss-proj .visually-hidden').text(),
        file: row.find('.ss-file code').text(),
      })),
    ).toEqual([{ project: world[0].name, file: `${world[0].path}/AGENTS.md` }])

    // Close: the form's method="dialog" submit (the T-149 machinery) —
    // the window unmounts, the pill remains.
    await wrapper.find('.modal-actions button[value="close"]').trigger('click')
    await flushPromises()
    expect(wrapper.findComponent(UnsyncedChangesDialog).exists()).toBe(false)
    expect(wrapper.find('.sync-counter').exists()).toBe(true)
  })

  it("the dialog's Run sync closes the window and lands in the panel's ONE entry (reading 4)", async () => {
    stageWritable()
    stageDirty(1)
    const wrapper = await mountPanel()
    await wrapper.find('.sync-counter').trigger('click')
    expect(wrapper.findComponent(UnsyncedChangesDialog).exists()).toBe(true)

    // The start is the dialog's button — but the entry is the panel's
    // exposed run(): the same fold a panel-button start produces.
    await wrapper.find('.modal-actions button[type="button"].btn-primary').trigger('click')
    await flushPromises()

    // The window closed (the owner hides it before the run starts).
    expect(wrapper.findComponent(UnsyncedChangesDialog).exists()).toBe(false)
    // The run landed through that entry: the stamp moved in and the
    // store's post-run read re-derived the counter (the mock's
    // after-sync pass cleared the flags — the completed-run e2e of the
    // panel battery, started from the dialog).
    expect(wrapper.find('.sync-last strong').exists()).toBe(true)
    expect(counterTextOf(wrapper)).toContain('no projects with unsynced changes')
  })

  it('the dialog opens mid-run (reading 3) and its run button is disabled while a run is live', async () => {
    stageWritable()
    stageDirty(1)
    let release!: (outcome: SyncRunOutcomeWire) => void
    const held = new Promise<SyncRunOutcomeWire>((resolve) => {
      release = resolve
    })
    const real = ipc.commands.syncRun
    let calls = 0
    ipc.commands.syncRun = () => {
      calls += 1
      return held
    }
    try {
      const wrapper = await mountPanel()
      // A live run (the panel's own start, held): the optimistic flag
      // is up, the panel button rests (announced — the property never
      // moves, the ruling).
      await runButtonOf(wrapper).trigger('click')
      expect(calls).toBe(1)
      expect((runButtonOf(wrapper).element as HTMLButtonElement).disabled).toBe(false)
      expect(runButtonOf(wrapper).attributes('aria-disabled')).toBe('true')

      // The pill still opens (reading 3: the spec's unconditional
      // sentence — the demo's mid-run gate is declined).
      await wrapper.find('.sync-counter').trigger('click')
      expect(wrapper.findComponent(UnsyncedChangesDialog).exists()).toBe(true)
      // MAIN-030 from the dialog: no second start. The acceptance
      // twin of the button's click-through (D-351 reading 1): the
      // disabled dialog button delivers nothing — still one command.
      const dialogRun = wrapper.find('.modal-actions button[type="button"].btn-primary')
      expect((dialogRun.element as HTMLButtonElement).disabled).toBe(true)
      await dialogRun.trigger('click')
      expect(calls).toBe(1)

      // The run ends: the flag frees and the dialog's button follows.
      const heldSummary = wireSummaryFor({ run_id: 'run-dialog', verdict: 'success' })
      mockState().lastSyncSuccessAt = heldSummary.finished_at
      mockState().lastSyncRun = { summary: heldSummary, errorCode: null }
      release({ outcome: 'completed', summary: heldSummary })
      await flushPromises()
      expect((dialogRun.element as HTMLButtonElement).disabled).toBe(false)
    } finally {
      ipc.commands.syncRun = real
    }
  })
})

// ---------------------------------------------------------------------------
// 2c. The empty-build confirmation (T-202, D-25, §9.4 phase 1 step 6):
// the run's needsConfirmation answer opens the shared renderer's ask
// (the D-352 readings); confirming re-calls with confirm_empty=true
// through the panel's ONE entry; Cancel and Esc decline — no second
// call (the asker's run row is already terminal, D-138).
// ---------------------------------------------------------------------------

describe('SyncPanel: the empty-build confirmation (T-202, D-25)', () => {
  /**
   * Wraps the REAL mock's `sync_run` so every call's argument is
   * recorded and the answer stays the mock's own (the gate arm and the
   * confirmed re-call both run the world's code, not a stub verdict).
   * The argument list IS the acceptance oracle: the first call carries
   * `null`, the confirmed re-call `true` (§9.4 phase 1 step 6; the
   * bindings doc's contract) — and a decline adds no call at all.
   */
  function recordSyncRun(): { calls: Array<boolean | null>; restore: () => void } {
    const real = ipc.commands.syncRun
    const calls: Array<boolean | null> = []
    ipc.commands.syncRun = (confirmEmpty: boolean | null) => {
      calls.push(confirmEmpty)
      return real(confirmEmpty)
    }
    return {
      calls,
      restore: () => {
        ipc.commands.syncRun = real
      },
    }
  }

  it('the gate answer opens the ask naming the projects; Cancel declines with no second run', async () => {
    // A THIRD active project stays unflagged: the filtered join (the
    // wire's ids against the columns) must name the flagged two only —
    // an unfiltered render would list all three (the round-1 P2-1
    // falsifiable shape).
    resetMockState({ ...PROFILE, projects: 4, archivedProjects: 1 })
    stageWritable()
    const rows = activeRows()
    rows[0].emptyBuildOverNonEmptyFile = true
    rows[1].emptyBuildOverNonEmptyFile = true
    const { calls, restore } = recordSyncRun()
    try {
      const wrapper = await mountPanel()
      await runButtonOf(wrapper).trigger('click')
      await flushPromises()

      // The ask: the shared renderer over the plural count sentence
      // and the two flagged names in sort_order (the wire's ids joined
      // through the projects columns — the D-352 reading 3 join). The
      // confirm button is the danger tone (reading 2: the wipe's copy
      // is exportable, not in-app restorable — the strict NFR-021
      // reading makes the write destructive).
      expect(wrapper.find('dialog.modal').exists()).toBe(true)
      expect(wrapper.findAll('h2').some((h2) => h2.text() === 'Empty sync result')).toBe(true)
      // The parity pair (D-492): the count sentence reads from the
      // message block's visually-hidden name span; the twin read
      // selects on the aria-hidden attribute (review r1 P2-2).
      expect(wrapper.find('.modal-text .visually-hidden').text()).toContain('2 projects')
      expect(wrapper.get('.modal-text span[aria-hidden="true"]').text()).toContain('2 projects')
      expect(
        wrapper.findAll('.sync-empty-list li').map((li) => li.get('.visually-hidden').text()),
      ).toEqual([rows[0].name, rows[1].name])
      expect(
        wrapper
          .findAll('.sync-empty-list li')
          .map((li) => li.get('span[aria-hidden="true"]').text()),
      ).toEqual([rows[0].name, rows[1].name])
      expect(
        wrapper.find('.modal-actions button[value="confirm"]').classes().includes('btn-danger'),
      ).toBe(true)

      // The decline: the asker's run is already terminal (D-138) —
      // closing the window sends nothing further, and the gate stop is
      // not a refusal (an ok outcome): the button is free, no strip.
      await wrapper.find('.modal-actions button[value="cancel"]').trigger('click')
      await flushPromises()
      expect(wrapper.find('dialog.modal').exists()).toBe(false)
      expect(calls).toEqual([null])
      expect((runButtonOf(wrapper).element as HTMLButtonElement).disabled).toBe(false)
      expect(wrapper.find('.sync-panel-error').exists()).toBe(false)
    } finally {
      restore()
    }
  })

  it('confirming re-runs with confirm_empty=true through the ONE entry and folds the completed run', async () => {
    stageWritable()
    stageDirty(1)
    activeRows()[0].emptyBuildOverNonEmptyFile = true
    const { calls, restore } = recordSyncRun()
    try {
      const wrapper = await mountPanel()
      expect(counterTextOf(wrapper)).toContain('1 project with unsynced changes')

      await runButtonOf(wrapper).trigger('click')
      await flushPromises()
      expect(wrapper.find('dialog.modal').exists()).toBe(true)

      await wrapper.find('.modal-actions button[value="confirm"]').trigger('click')
      await flushPromises()

      // The re-call is a full new run WITH the flag (§9.4 phase 1
      // step 6: the first call carried null, the confirmed one true).
      expect(calls).toEqual([null, true])
      // The ask closed, and the finished re-call opened the summary —
      // the modal now open is THAT window (T-462, MAIN-024's "When it
      // finishes"), not the ask — and the completed run folded: the
      // stamp moved in (MAIN-027) and the store's post-run read
      // re-derived the counter (the mock's after-sync pass cleared the
      // flags — D-339 reading 5's reload, re-homed, D-402).
      expect(wrapper.findAll('h2').some((h2) => h2.text() === 'Empty sync result')).toBe(false)
      expect(wrapper.findComponent(SyncSummaryDialog).exists()).toBe(true)
      expect(wrapper.find('.sync-last strong').exists()).toBe(true)
      expect(counterTextOf(wrapper)).toContain('no projects with unsynced changes')
    } finally {
      restore()
    }
  })

  it('Esc declines too: the canonical close sends no second run', async () => {
    stageWritable()
    activeRows()[0].emptyBuildOverNonEmptyFile = true
    const { calls, restore } = recordSyncRun()
    try {
      const wrapper = await mountPanel()
      await runButtonOf(wrapper).trigger('click')
      await flushPromises()
      expect(wrapper.find('dialog.modal').exists()).toBe(true)

      // The owned Esc flow (BaseModal's document-level capture
      // listener; the ConfirmDialog.spec pressKey idiom): the close
      // resolves '' → 'close' — the same decline arm as Cancel
      // (D-352 reading 4).
      const target = document.activeElement ?? document.body
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      await flushPromises()
      expect(wrapper.find('dialog.modal').exists()).toBe(false)
      expect(calls).toEqual([null])
    } finally {
      restore()
    }
  })

  it('the count sentence stays the wire fact while an unresolvable id renders no row', async () => {
    // The benign-race arm of the reading-3 join (the round-1 P2-1):
    // the wire names TWO projects, the columns resolve one. The
    // sentence keeps the WIRE's count (an overclaim would hide a
    // destructive fact; an underclaim would invent one) while the
    // ghost id renders no row.
    stageWritable()
    const rows = activeRows()
    rows[0].emptyBuildOverNonEmptyFile = true
    const real = ipc.commands.syncRun
    ipc.commands.syncRun = () =>
      Promise.resolve({
        outcome: 'needsConfirmation',
        projects: [rows[0].id, 'ghost-project-id'],
      })
    try {
      const wrapper = await mountPanel()
      await runButtonOf(wrapper).trigger('click')
      await flushPromises()

      expect(wrapper.find('dialog.modal').exists()).toBe(true)
      expect(wrapper.find('.modal-text .visually-hidden').text()).toContain('2 projects')
      const names = wrapper.findAll('.sync-empty-list li')
      expect(names).toHaveLength(1)
      expect(names[0]?.get('.visually-hidden').text()).toBe(rows[0].name)
      // The parity twins (review r1 P2-2).
      expect(wrapper.get('.modal-text span[aria-hidden="true"]').text()).toContain('2 projects')
      expect(names[0]?.get('span[aria-hidden="true"]').text()).toBe(rows[0].name)
    } finally {
      ipc.commands.syncRun = real
    }
  })

  it("the same flow starts from the Unsynced changes dialog's Run sync (the second surface)", async () => {
    stageWritable()
    stageDirty(1)
    activeRows()[0].emptyBuildOverNonEmptyFile = true
    const { calls, restore } = recordSyncRun()
    try {
      const wrapper = await mountPanel()
      await wrapper.find('.sync-counter').trigger('click')
      expect(wrapper.findComponent(UnsyncedChangesDialog).exists()).toBe(true)

      // The dialog's start lands in the panel's ONE entry (reading 4);
      // the gate answer opens the ask over the already-closed window.
      await wrapper.find('.modal-actions button[type="button"].btn-primary').trigger('click')
      await flushPromises()
      expect(wrapper.findComponent(UnsyncedChangesDialog).exists()).toBe(false)
      expect(wrapper.find('dialog.modal').exists()).toBe(true)
      // The singular count sentence (one flagged project — the plural
      // arm is pinned by the button-surface test above).
      expect(wrapper.find('.modal-text').text()).toContain('1 project is empty')

      await wrapper.find('.modal-actions button[value="confirm"]').trigger('click')
      await flushPromises()
      expect(calls).toEqual([null, true])
      expect(wrapper.find('.sync-last strong').exists()).toBe(true)
    } finally {
      restore()
    }
  })
})

// ---------------------------------------------------------------------------
// 2c. The run summary window (T-462, MAIN-024: "When it finishes, a
// summary opens" — D-357's follow-up (a)): the panel's ONE run entry
// owns the opening, gated on the §9.4 phase-4 finish (step 3's
// success/partial/failed; step 5's "show the summary"). The harness
// runs the REAL dialog over the REAL store (the Unsynced block's
// posture): the pin is the window's presence, not its inner render —
// the render itself is SyncSummaryDialog.spec's.
// ---------------------------------------------------------------------------

describe('SyncPanel: the mid-run Cancel control (T-552, §9.4 phase 2 step 3)', () => {
  it('the control lives exactly while a run holds the flag, and the rule-7 latch keeps ONE send across the await', async () => {
    stageWritable()
    // The held-command idiom: the run stays live (the button mounted)
    // and the cancel's await window stays open (the latch observable).
    let releaseRun!: (outcome: SyncRunOutcomeWire) => void
    const heldRun = new Promise<SyncRunOutcomeWire>((resolve) => {
      releaseRun = resolve
    })
    let releaseCancel!: (outcome: SyncCancelOutcomeWire) => void
    const heldCancel = new Promise<SyncCancelOutcomeWire>((resolve) => {
      releaseCancel = resolve
    })
    const realRun = ipc.commands.syncRun
    ipc.commands.syncRun = () => heldRun
    const cancelSpy = vi.spyOn(ipc.commands, 'syncCancel').mockImplementation(() => heldCancel)
    try {
      const wrapper = await mountPanel()
      // No run — no control (the natural lifecycle: born with the run,
      // dying with it).
      expect(wrapper.find('.sync-cancel').exists()).toBe(false)

      await runButtonOf(wrapper).trigger('click')
      const cancel = wrapper.find('.sync-cancel')
      expect(cancel.exists()).toBe(true)
      expect(cancel.attributes('aria-label')).toBe('Cancel the running sync')

      // Two clicks in the same synchronous frame: the first takes the
      // latch, the second drops — ONE send (a mutant dropping the
      // latch reddens exactly here).
      await cancel.trigger('click')
      await cancel.trigger('click')
      expect(cancelSpy).toHaveBeenCalledTimes(1)
      releaseCancel({ outcome: 'cancelled' })
      await flushPromises()
      // The latch re-arms after the send settles: a further click is a
      // NEW send (the guard is the await window's, not a one-shot).
      expect(cancelSpy).toHaveBeenCalledTimes(1)
      await cancel.trigger('click')
      expect(cancelSpy).toHaveBeenCalledTimes(2)
      releaseCancel({ outcome: 'nothingToCancel' })
      await flushPromises()

      // The run's own answer concludes it: the aborted summary is the
      // authoritative outcome — the panel returns to rest with NO
      // summary window (the stop never reached the finish, D-409's
      // gate) and NO error strip (a state answer, never an error).
      releaseRun({
        outcome: 'completed',
        summary: wireSummaryFor({ run_id: 'r', verdict: 'aborted' }),
      })
      await flushPromises()
      expect(wrapper.find('.sync-cancel').exists()).toBe(false)
      expect(wrapper.find('.sync-progress').attributes('hidden')).toBeDefined()
      expect(wrapper.findComponent(SyncSummaryDialog).exists()).toBe(false)
      expect(wrapper.find('.sync-panel-error .app-error').exists()).toBe(false)
      expect(runButtonOf(wrapper).attributes('aria-disabled')).toBeUndefined()
    } finally {
      ipc.commands.syncRun = realRun
    }
  })

  it("the click reaches sync_cancel through the store's ONE seam over the REAL mock, and the state answer is consumed silently", async () => {
    stageWritable()
    let releaseRun!: (outcome: SyncRunOutcomeWire) => void
    const heldRun = new Promise<SyncRunOutcomeWire>((resolve) => {
      releaseRun = resolve
    })
    const realRun = ipc.commands.syncRun
    ipc.commands.syncRun = () => heldRun
    // The REAL mock cancel: with the held run the stand-in's flag is
    // down, so the honest answer is the converging no-op — the pin is
    // the WIRING (the button's click lands on `sync_cancel`), not the
    // pipeline's latch (the store's aborted-arm test owns that road).
    const cancelSpy = vi.spyOn(ipc.commands, 'syncCancel')
    try {
      const wrapper = await mountPanel()
      await runButtonOf(wrapper).trigger('click')
      expect(wrapper.find('.sync-cancel').exists()).toBe(true)

      await wrapper.find('.sync-cancel').trigger('click')
      await flushPromises()
      expect(cancelSpy).toHaveBeenCalledTimes(1)
      // The state answer rendered nothing: no error strip, the run
      // still live (its own answer has not resolved).
      expect(wrapper.find('.sync-panel-error .app-error').exists()).toBe(false)
      expect(wrapper.find('.sync-progress').attributes('hidden')).toBeUndefined()

      // The run's OWN answer (the aborted stop) is the outcome the
      // panel renders: the region closes, the control unmounts, and
      // the summary stays shut — the cancelled arm of the
      // cancel-vs-finish discriminator.
      releaseRun({
        outcome: 'completed',
        summary: wireSummaryFor({ run_id: 'r2', verdict: 'aborted' }),
      })
      await flushPromises()
      expect(wrapper.find('.sync-cancel').exists()).toBe(false)
      expect(wrapper.find('.sync-progress').attributes('hidden')).toBeDefined()
      expect(wrapper.findComponent(SyncSummaryDialog).exists()).toBe(false)
    } finally {
      ipc.commands.syncRun = realRun
    }
  })
})

describe('SyncPanel: the run summary window (T-462, MAIN-024)', () => {
  it('a finished run opens the summary window (§9.4 phase 4 step 5)', async () => {
    stageWritable()
    stageDirty(2)
    const wrapper = await mountPanel()
    expect(wrapper.findComponent(SyncSummaryDialog).exists()).toBe(false)

    await runButtonOf(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.findComponent(SyncSummaryDialog).exists()).toBe(true)
    // The window serves THIS run: the outcome badge is the catalog's
    // own success word — the run's verdict, not a stale attempt's.
    expect(wrapper.find('.ss-run-badge').text()).toBe('success')
  })

  it('an aborted run opens no summary — the stop never reached the finish', async () => {
    stageWritable()
    // The cancel latch lands inside the live window (the store.spec
    // aborted idiom): the wrapper latches while the run stands in its
    // first await — the mock's flag is set synchronously, so the one
    // consultation sees it and answers the aborted summary.
    const real = ipc.commands.syncRun
    ipc.commands.syncRun = async (confirmEmpty: boolean | null) => {
      const runPromise = real(confirmEmpty)
      await ipc.commands.syncCancel()
      return runPromise
    }
    try {
      const wrapper = await mountPanel()
      await runButtonOf(wrapper).trigger('click')
      await flushPromises()

      expect(wrapper.findComponent(SyncSummaryDialog).exists()).toBe(false)
    } finally {
      ipc.commands.syncRun = real
    }
  })

  it('a refused run opens no summary — nothing ran', async () => {
    const real = ipc.commands.syncRun
    ipc.commands.syncRun = async () => {
      throw mockAppError('E_DB_LOCKED', 'errors.db_locked')
    }
    try {
      const wrapper = await mountPanel()
      await runButtonOf(wrapper).trigger('click')
      await flushPromises()

      expect(wrapper.find('.sync-panel-error .app-error').exists()).toBe(true)
      expect(wrapper.findComponent(SyncSummaryDialog).exists()).toBe(false)
    } finally {
      ipc.commands.syncRun = real
    }
  })

  it('the D-25 ask is not a finish: the gate opens the ask, the summary stays closed', async () => {
    stageWritable()
    activeRows()[0].emptyBuildOverNonEmptyFile = true
    const wrapper = await mountPanel()
    await runButtonOf(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.find('dialog.modal').exists()).toBe(true)
    expect(wrapper.findComponent(SyncSummaryDialog).exists()).toBe(false)
  })

  it('a run finishing while the Unsynced window is open stacks the summary on top (§11.3 order)', async () => {
    stageWritable()
    stageDirty(2)
    let release!: (outcome: SyncRunOutcomeWire) => void
    const held = new Promise<SyncRunOutcomeWire>((resolve) => {
      release = resolve
    })
    const real = ipc.commands.syncRun
    ipc.commands.syncRun = () => held
    try {
      const wrapper = await mountPanel()
      await runButtonOf(wrapper).trigger('click')
      // The pill opens mid-run (the D-342 reading 3): the window stays
      // open over the live run.
      await wrapper.find('.sync-counter').trigger('click')
      await flushPromises()
      expect(wrapper.findComponent(UnsyncedChangesDialog).exists()).toBe(true)

      // The run finishes under the open window: the summary stacks on
      // top (BaseModal's registry — the topmost window owns Esc); the
      // Unsynced window stays open beneath.
      const summary = wireSummaryFor({ run_id: 'run-stack', verdict: 'success' })
      mockState().lastSyncSuccessAt = summary.finished_at
      mockState().lastSyncRun = { summary, errorCode: null }
      release({ outcome: 'completed', summary })
      await flushPromises()
      expect(wrapper.findComponent(UnsyncedChangesDialog).exists()).toBe(true)
      expect(wrapper.findComponent(SyncSummaryDialog).exists()).toBe(true)

      // The §11.3 order, behaviorally: Esc closes the TOPMOST window
      // (the summary) and the Unsynced window beneath stays.
      const target = document.activeElement ?? document.body
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      await flushPromises()
      expect(wrapper.findComponent(SyncSummaryDialog).exists()).toBe(false)
      expect(wrapper.findComponent(UnsyncedChangesDialog).exists()).toBe(true)
    } finally {
      ipc.commands.syncRun = real
    }
  })
})

// ---------------------------------------------------------------------------
// 2c. The last-run summary opener (T-575, MAIN-024/031, OUT-009): the
// summary window's second open path beside the finish gate. The pins
// ride the REAL mock IPC — a stored attempt is seeded the only honest
// way (the mock's one-run memory, exactly what `sync_last_result`
// serves), never a store hand-install.
// ---------------------------------------------------------------------------

describe('SyncPanel: the last-run summary opener (T-575, MAIN-024/031, OUT-009)', () => {
  it('the affordance exists with its accessible name once a last terminal run is served', async () => {
    // The run happened in another generation (the app restarted into a
    // world whose database holds a terminal row): the seeded memory is
    // what `sync_last_result` answers, the panel's mount load folds it.
    mockState().lastSyncRun = {
      summary: wireSummaryFor({ run_id: 'r-stored', verdict: 'success' }),
      errorCode: null,
    }
    const wrapper = await mountPanel()

    const opener = wrapper.find('.sync-summary-open')
    expect(opener.exists()).toBe(true)
    // The accessible name is the visible label: a real button, no
    // name override, no disable — the name announces the window it
    // opens (the label reuses the window's own title key).
    expect(opener.attributes('type')).toBe('button')
    expect(opener.attributes('aria-label')).toBeUndefined()
    expect(opener.attributes('disabled')).toBeUndefined()
    expect(opener.text()).toBe(i18n.global.t('sync.summaryTitle'))
  })

  it('clicking the opener opens the window over the served attempt (mock IPC)', async () => {
    const stored = wireSummaryFor({
      run_id: 'r-stored',
      verdict: 'partial',
      projects_skipped: 2,
    })
    mockState().lastSyncRun = { summary: stored, errorCode: null }
    const wrapper = await mountPanel()
    expect(wrapper.findComponent(SyncSummaryDialog).exists()).toBe(false)

    await wrapper.find('.sync-summary-open').trigger('click')
    await flushPromises()

    // The window is open and renders THE served attempt — the badge is
    // the stored verdict's own §6.2 word (the window's own battery pins
    // the badge, chips and table this read feeds).
    expect(wrapper.findComponent(SyncSummaryDialog).exists()).toBe(true)
    expect(wrapper.find('.ss-run-badge').text()).toBe(stored.verdict)
  })

  it('the recovery story: an aborted run opened nothing, the opener opens its row', async () => {
    stageWritable()
    // The cancel latch lands inside the live window (the store.spec
    // aborted idiom): the run answers aborted — a stop that never
    // reached the finish, so the gate opens nothing (the battery's own
    // pin above) — yet the row IS terminal.
    const real = ipc.commands.syncRun
    ipc.commands.syncRun = async (confirmEmpty: boolean | null) => {
      const runPromise = real(confirmEmpty)
      await ipc.commands.syncCancel()
      return runPromise
    }
    try {
      const wrapper = await mountPanel()
      await runButtonOf(wrapper).trigger('click')
      await flushPromises()
      expect(wrapper.findComponent(SyncSummaryDialog).exists()).toBe(false)

      // The opener now exists — the aborted attempt is the last
      // terminal run — and opens the window on ITS verdict: the honest
      // aborted word (D-357 reading 2 — a stopped attempt opened cold
      // must not mislabel itself).
      await wrapper.find('.sync-summary-open').trigger('click')
      await flushPromises()
      expect(wrapper.findComponent(SyncSummaryDialog).exists()).toBe(true)
      expect(wrapper.find('.ss-run-badge').text()).toBe('aborted')
    } finally {
      ipc.commands.syncRun = real
    }
  })

  it('a backup-failure refusal folds the committed aborted row: the opener appears and serves it (S10, MAIN-024)', async () => {
    // The S10 shape (the spec §8 scenario this pin closes — D-520
    // reading 1's fork, resolved by MAIN-024's on-demand sentence):
    // `sync_run` REJECTS with the typed `E_BACKUP_FAILED` envelope
    // while the attempt's own row lands terminal in the database
    // (D-138's P3-4 ruling — the abort commits before the answer
    // crosses), so `sync_last_result` now serves the `aborted` row.
    // The staging writes the one-run memory the honest way — the
    // mock's documented state seam, inside the stubbed answer, the
    // producer's own commit order — never a store hand-install.
    const real = ipc.commands.syncRun
    ipc.commands.syncRun = async () => {
      mockState().lastSyncRun = {
        summary: wireSummaryFor({ run_id: 'r-aborted', verdict: 'aborted' }),
        errorCode: 'E_BACKUP_FAILED',
      }
      throw mockAppError('E_BACKUP_FAILED', 'errors.backup_failed')
    }
    try {
      const wrapper = await mountPanel()
      // The fresh world: no terminal run served yet, no opener.
      expect(wrapper.find('.sync-summary-open').exists()).toBe(false)

      await runButtonOf(wrapper).trigger('click')
      await flushPromises()

      // The refusal presents (the Err arm's designed surface, D-363
      // reading 4) and opens nothing on its own — an aborted run never
      // reached the §9.4 finish (the gate's own reading, S10's
      // no-auto-open pin).
      expect(wrapper.find('.sync-panel-error .app-error').exists()).toBe(true)
      expect(wrapper.findComponent(SyncSummaryDialog).exists()).toBe(false)

      // The refusal arm's fold landed (T-585): the committed aborted
      // row is the served fact, the opener exists — MAIN-024's
      // on-demand sentence, "including the aborted and interrupted
      // ones the automatic open never shows" — and opens the window
      // on THIS run's verdict (the fresh world's only terminal run is
      // the attempt that just aborted).
      expect(wrapper.find('.sync-summary-open').exists()).toBe(true)
      await wrapper.find('.sync-summary-open').trigger('click')
      await flushPromises()
      expect(wrapper.findComponent(SyncSummaryDialog).exists()).toBe(true)
      expect(wrapper.find('.ss-run-badge').text()).toBe('aborted')
    } finally {
      ipc.commands.syncRun = real
    }
  })

  it('noRuns keeps the affordance absent (reading 3), before and after the load settles', async () => {
    // Before the load settles: nothing claims (the honest-absence
    // posture, D-339 reading 3).
    const wrapper = mount(SyncPanel, {
      attachTo: document.body,
      global: { plugins: [createPinia(), i18n] },
    })
    mounted.push(wrapper)
    expect(wrapper.find('.sync-summary-open').exists()).toBe(false)
    await flushPromises()
    // The settled fresh world holds no terminal run: the affordance
    // stays absent — no dead control, and no window to open.
    expect(wrapper.find('.sync-summary-open').exists()).toBe(false)
    expect(wrapper.findComponent(SyncSummaryDialog).exists()).toBe(false)
  })

  it('a failed read hides the affordance while the store keeps the last good summary', async () => {
    // The load-bearing case for the `!loadFailed` clause: the world
    // HAS a served attempt first (the opener stands), then a LATER
    // read fails — the store keeps the last good `lastRun` by design
    // (other consumers load the same store), so a pin that only
    // mounted a fresh world (lastRun already null) would pass with the
    // clause deleted from the gate.
    mockState().lastSyncRun = {
      summary: wireSummaryFor({ run_id: 'r-stored', verdict: 'success' }),
      errorCode: null,
    }
    const wrapper = await mountPanel()
    expect(wrapper.find('.sync-summary-open').exists()).toBe(true)

    const real = ipc.commands.syncLastResult
    ipc.commands.syncLastResult = () =>
      Promise.reject(mockAppError('E_DB_LOCKED', 'errors.db_locked'))
    try {
      const store = useSyncStore()
      await store.load()
      expect(wrapper.find('.sync-panel-error .app-error').exists()).toBe(true)
      expect(wrapper.find('.sync-summary-open').exists()).toBe(false)
    } finally {
      ipc.commands.syncLastResult = real
    }
  })

  it('the opener works mid-run and shows the last TERMINAL attempt, not the live one', async () => {
    stageWritable()
    // A previous attempt stands in the memory; a new run is held live.
    mockState().lastSyncRun = {
      summary: wireSummaryFor({ run_id: 'r-prev', verdict: 'partial' }),
      errorCode: null,
    }
    let release!: (outcome: SyncRunOutcomeWire) => void
    const held = new Promise<SyncRunOutcomeWire>((resolve) => {
      release = resolve
    })
    const real = ipc.commands.syncRun
    ipc.commands.syncRun = () => held
    try {
      const wrapper = await mountPanel()
      await runButtonOf(wrapper).trigger('click')
      // Mid-run (the optimistic start, the Run button resting): the
      // opener has no guard — the pill's own mid-run precedent.
      await wrapper.find('.sync-summary-open').trigger('click')
      await flushPromises()
      expect(wrapper.findComponent(SyncSummaryDialog).exists()).toBe(true)
      // The window serves the previous attempt: the live run has not
      // concluded, so the newest TERMINAL attempt is the stored one.
      expect(wrapper.find('.ss-run-badge').text()).toBe('partial')

      // Release the run the honest way: a real `sync_run` writes the
      // mock's one-run memory (the post-run columns read re-serves it),
      // so the held stub records the answer before releasing — the
      // existing stacking pin's idiom.
      const live = wireSummaryFor({ run_id: 'r-live', verdict: 'success' })
      mockState().lastSyncRun = { summary: live, errorCode: null }
      release({ outcome: 'completed', summary: live })
      await flushPromises()
      // The finish's own act lands on the ALREADY open window (show()
      // on an open dialog is a void-payload reset, no remount) — the
      // content reads the store's newest fact, the new answer.
      expect(wrapper.findComponent(SyncSummaryDialog).exists()).toBe(true)
      expect(wrapper.find('.ss-run-badge').text()).toBe('success')
    } finally {
      ipc.commands.syncRun = real
    }
  })
})

// ---------------------------------------------------------------------------
// 3. The pinned layout (MAIN-025, source pins — the readFileSync
// pattern: the stylesheet IS the artifact the webview renders; the
// dynamic proof is §15's E2E row).
// ---------------------------------------------------------------------------

/** Removes CSS comments so prose cannot fake a declaration. */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

/** Returns the balanced `{…}` body of the first block whose header
 * contains `headerNeedle` (e.g. a `@media` condition). */
function extractBlock(css: string, headerNeedle: string): string {
  const header = css.indexOf(headerNeedle)
  if (header === -1) throw new Error(`block header not found: ${headerNeedle}`)
  const open = css.indexOf('{', header)
  let depth = 0
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++
    else if (css[i] === '}') {
      depth--
      if (depth === 0) return css.slice(open + 1, i)
    }
  }
  throw new Error(`unbalanced braces after: ${headerNeedle}`)
}

describe('the pinned layout (MAIN-025, source pins)', () => {
  it('the syncbar is flex:none in the .app column whose matrix region scrolls', () => {
    // The panel itself: a fixed row (the rule lives here — a mutant
    // dropping flex:none lets the bar flex into the scroll region).
    expect(extractBlock(stripComments(syncPanelCss), '.syncbar')).toContain('flex: none')
    // The shell column: toolbar, matrix region, syncbar stacked —
    // the column is the pinned row's frame (base.css).
    const app = extractBlock(stripComments(baseCss), '.app {')
    expect(app).toContain('display: flex')
    expect(app).toContain('flex-direction: column')
    // The region between the fixed rows scrolls (matrix-frame.css) —
    // the button stays visible at any scroll position.
    const wrap = extractBlock(stripComments(matrixFrameCss), '.matrix-wrap')
    expect(wrap).toContain('flex: 1 1 auto')
    expect(wrap).toContain('overflow: hidden')
  })

  it('main.css ships the sync panel stylesheet (the route into the app)', () => {
    // The computed/source pins above inject and read the stylesheet
    // by path; the webview gets it only through main.css's import
    // (the theme.spec.ts import-pin pattern).
    const css = stripComments(mainCss)
    expect(css).toContain("@import '../components/shell/sync-panel.css'")
  })
})

// ---------------------------------------------------------------------------
// The component states (UI-022's two arms)
// ---------------------------------------------------------------------------

// happy-dom device emulation (the module header's emulation notes).
function device(): { prefersReducedMotion: string } {
  const emulated = (
    window as unknown as {
      happyDOM?: { settings?: { device?: { prefersReducedMotion?: unknown } } }
    }
  ).happyDOM?.settings?.device
  if (!emulated || typeof emulated.prefersReducedMotion !== 'string') {
    throw new Error(
      'reduce-motion emulation needs the happy-dom environment (vite.config.ts test.environment)',
    )
  }
  return emulated as { prefersReducedMotion: string }
}

function spinnerOf(wrapper: VueWrapper): HTMLElement {
  return elOf(wrapper, '.sync-spinner')
}

describe('SyncPanel spinner motion (UI-022, D-257)', () => {
  it('animates under the default OS state: sync-spin runs, the gate idle', async () => {
    // The premise of "turned off": with motion allowed the spinner
    // carries the shipped animation — the shorthand getter reads the
    // authored cascade back (happy-dom does not expand shorthands into
    // longhand getters, so the whole declaration is the oracle).
    const wrapper = await mountPanel()
    const cs = window.getComputedStyle(spinnerOf(wrapper))
    expect(cs.animation).toBe('sync-spin 0.9s linear infinite')
    // The accent segment is half of the accent→line flip the reduce arm
    // asserts (review P2-3): the default ring must actually differ.
    expect(cs.borderBlockStartColor).toBe('#0a6cff')
    // The gate must be INACTIVE here, not merely present: an element
    // with no authored motion shows an empty transition-duration while
    // the gate is media-scoped, and 0.01ms if the gate ever leaks
    // outside the @media (review P2-2's unconditional-gate mutation).
    expect(window.getComputedStyle(elOf(wrapper, '.syncbar')).transitionDuration).toBe('')
  })

  it('turns the animation off under reduce motion: static ring, capped longhands', async () => {
    device().prefersReducedMotion = 'reduce'
    const wrapper = await mountPanel()
    const cs = window.getComputedStyle(spinnerOf(wrapper))
    // sync-summary.css's reduced rule: no spin …
    expect(cs.animation).toBe('none')
    // … and a uniform static ring (the accent segment swapped for the
    // line color — a stopped spinner must not read as mid-spin).
    expect(cs.borderBlockStartColor).toBe('#9aa3ad')
    // motion.css's universal gate caps the animation longhands with
    // !important — belt to the local rule's braces: even if a future
    // edit re-adds a name here, the gate holds the motion at 0.01ms × 1.
    expect(cs.animationDuration).toBe('0.01ms')
    expect(cs.animationIterationCount).toBe('1')
  })
})

// ---------------------------------------------------------------------------
// Source pins (the theme.spec.ts style): the gate's reach cannot be
// computed for pseudo-elements in happy-dom, so its shape is pinned on
// the shipped source — the files these tests read are the files the
// webview renders.
// ---------------------------------------------------------------------------

const REDUCED = 'prefers-reduced-motion: reduce'

describe('the shipped motion stylesheets (source pins)', () => {
  it('main.css ships both motion stylesheets, gate before spinner (the route into the app)', () => {
    // The computed assertions above inject the stylesheets by path; the
    // webview gets them only through main.css's imports. Dropping either
    // import would otherwise unwire the whole feature with every test
    // green (review P1-1; the theme.spec.ts import-pin pattern).
    const css = stripComments(mainCss)
    const motion = css.indexOf("@import '../styles/motion.css'")
    const spinner = css.indexOf("@import '../components/sync/sync-summary.css'")
    expect(motion, 'motion.css must be imported by main.css').toBeGreaterThan(-1)
    expect(spinner, 'sync-summary.css must be imported by main.css').toBeGreaterThan(-1)
    // The documented cascade order (motion first), now a checked fact.
    expect(motion).toBeLessThan(spinner)
  })

  it('motion.css gates every element and pseudo — animations and transitions alike', () => {
    const css = stripComments(motionCss)
    // Exactly one reduce block: the gate is the single switch point
    // (the spinner's local rule lives in its own stylesheet's block).
    expect(css.match(/@media[^{]*prefers-reduced-motion/g)?.length).toBe(1)
    // The prelude is pinned EXACTLY: a widened comma list would make the
    // gate apply in every OS state (happy-dom ANDs such lists — the
    // header's fourth quirk), capping motion for everyone.
    expect(css).toContain('@media (prefers-reduced-motion: reduce) {')
    const gate = extractBlock(css, REDUCED)
    // The universal selector with pseudos: the app's other animation
    // rides a ::before (the matrix caret-btn's transform transition,
    // D-257's inventory) — dropping a pseudo here would leave it
    // animating under reduce motion.
    expect(gate).toMatch(/^\s*\*,\s*\*::before,\s*\*::after\s*\{/)
    expect(gate).toContain('animation-duration: 0.01ms !important')
    expect(gate).toContain('animation-iteration-count: 1 !important')
    expect(gate).toContain('transition-duration: 0.01ms !important')
  })

  it('sync-summary.css reduces the spinner to a static uniform ring', () => {
    const css = stripComments(syncSummaryCss)
    const reduced = extractBlock(css, REDUCED)
    const rule = extractBlock(reduced, '.sync-spinner')
    expect(rule).toContain('animation: none')
    expect(rule).toContain('border-block-start-color: var(--line)')
    // The animation the default arm asserts actually moves: the
    // keyframes body is pinned too (review P3-1 — a deleted @keyframes
    // would otherwise leave a silently dead spinner green).
    expect(extractBlock(css, '@keyframes sync-spin')).toMatch(/to\s*\{[^}]*rotate:\s*360deg/)
  })
})
