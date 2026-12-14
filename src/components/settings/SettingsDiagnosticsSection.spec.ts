// The Diagnostics section's behavior pins (T-210, DB-017, §6.3,
// LOG-005, SEC-008, D-333). The acceptance's oracles: the VIOLATIONS
// display (the served violations render with their facts) and the
// REMINDER (the SEC-008 sentence present at the logs-folder opener).
//
// The world is the REAL mock backend: resetMockState in beforeEach,
// then the specific arm a pin needs is staged — the violated world
// through setMockDbViolations (the T-210 driver; the undriven world
// answers the honest empty list), the journal through hand-built wire
// rows (the ActivityDialog posture: exact ids, timestamps and
// visibilities at the pinned positions), and the refusal arms ride
// the REAL §7.10 envelope shapes through one-shot spies (the house
// spy posture — the envelope objects copied from the backend's
// mappings: the recovery-mode E_DB_LOCKED + NoDatabase for db_verify,
// app_support.rs:87-119 (`managed_db`)/D-230 reading 7; the opener's E_DB_LOCKED +
// OpenerError, commands.rs:376-378). Every user-visible string is
// asserted as an INDEPENDENT literal from the catalogs (settings.json
// is this section's family catalog; the result chip's "Error
// reported" comes from activity.json through the shared mapper) —
// never by re-calling the component's own resolution path.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import SettingsDiagnosticsSection from './SettingsDiagnosticsSection.vue'
import { i18n } from '../../i18n'
import { ipc } from '../../ipc'
import type { ActivityEntryWire, DbVerifyViolationWire } from '../../ipc/contract'
import { mockState, resetMockState, setMockDbViolations } from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'
import { useProjectsStore } from '../../stores/projects/store'
import { useLibraryStore } from '../../stores/library/store'
import type { LibraryHeadingRow, LibraryInstructionRow } from '../../stores/library/types'

/** Any small world: the section reads only db_verify and the journal
 * page; the fixtures' project rows are never rendered here — except
 * by the T-428 name resolution, which needs one ACTIVE row (the
 * resolved-name pin) and one ARCHIVED row (the archived-name
 * resolution pin: the snapshot spans the store's both lists since
 * T-470/D-422 — the section's own mount read loads the archived
 * rows). */
const PROFILE: FixtureProfile = {
  seed: 11,
  projects: 2,
  instructions: 1,
  headings: 0,
  assignments: 1,
  archivedProjects: 1,
  variantsPerInstruction: 1,
  exclusions: 0,
}

/** The db_verify refusal WITHOUT a database: the recovery-mode
 * envelope (E_DB_LOCKED + the NoDatabase diagnostic — the real
 * managed_db fallback's shape, app_support.rs:87-119; D-230 reading 7;
 * the message key is the code's default, src-tauri/src/errors.rs —
 * the T-219 fixture's shape). */
const NO_DATABASE_ENVELOPE = {
  code: 'E_DB_LOCKED',
  message_key: 'errors.db_locked',
  params: {},
  details: { os_code: null, os_kind: 'NoDatabase', os_message: null },
} as const

/** A plain read-refusal envelope (no technical details attached —
 * the ErrorDetails-null form). */
const PLAIN_ENVELOPE = {
  code: 'E_DB_LOCKED',
  message_key: 'errors.db_locked',
  params: {},
  details: null,
} as const

/** The logs-folder opener's refusal: the same D-037 fallback with the
 * opener's own diagnostic (commands.rs:376-378). */
const OPENER_ENVELOPE = {
  code: 'E_DB_LOCKED',
  message_key: 'errors.db_locked',
  params: {},
  details: { os_code: null, os_kind: 'OpenerError', os_message: 'no file manager' },
} as const

/** A staged violated world, one violation per display surface: the
 * rule label, the scoped project line, the detail sentence. The
 * shapes are the wire DTO's (bindings.ts:2446–2508, field for
 * field). */
const STAGED: DbVerifyViolationWire[] = [
  {
    invariant: 'DB-010',
    entity_type: 'instruction',
    entity_id: 'instr-uuid-1',
    project_id: null,
    detail: { kind: 'variantCounts', active: 0, active_main: 0 },
  },
  {
    invariant: 'DB-012',
    entity_type: 'assignment',
    entity_id: 'proj-1/instr-2',
    project_id: 'proj-1',
    detail: { kind: 'missingVariant', variant_id: 'var-uuid-9' },
  },
  {
    invariant: 'DB-016',
    entity_type: 'variant',
    entity_id: 'var-uuid-3',
    project_id: null,
    detail: { kind: 'markerLine', line: 4, marker: '<!-- EUNOMIASYNC:BEGIN -->' },
  },
]

/** A hand-built journal row (the ActivityDialog posture); the
 * defaults name a diagnostic-visibility error.reported row — the one
 * producer of the diagnostic family (db_verify's sweep, D-230
 * reading 5). */
function entry(id: number, overrides: Partial<ActivityEntryWire> = {}): ActivityEntryWire {
  return {
    id,
    ts: `2026-11-20T12:00:${String(id % 60).padStart(2, '0')}.000Z`,
    level: 'error',
    visibility: 'diagnostic',
    action: 'error.reported',
    entity_type: null,
    entity_id: null,
    project_id: null,
    sync_run_id: null,
    result: 'error',
    details: null,
    ...overrides,
  }
}

const mounted: VueWrapper[] = []

/** The section reads the projects store (T-428), so the mount joins
 * the SAME instance the test reads through (the ActivityDialog
 * posture). */
let pinia: ReturnType<typeof createPinia>

const mountSection = (): VueWrapper => {
  const wrapper = mount(SettingsDiagnosticsSection, {
    global: { plugins: [i18n, pinia] },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return wrapper
}

/** The button whose label resolves from the given catalog key (the
 * REAL catalog — a renamed key fails the lookup loudly here too). */
const buttonByKey = (wrapper: VueWrapper, key: string) => {
  const label = i18n.global.t(key)
  const button = wrapper.findAll('button').find((candidate) => candidate.text() === label)
  if (button === undefined) throw new Error(`no button for ${key} ("${label}")`)
  return button
}

const click = (wrapper: VueWrapper, key: string): void => {
  const el = buttonByKey(wrapper, key).element
  if (!(el instanceof HTMLButtonElement)) throw new Error(`not a button: ${key}`)
  el.click()
}

/** The section refusal region (present only while a §7.10 envelope
 * of one of the three asks is rendered). */
const region = (wrapper: VueWrapper) => wrapper.find('.diag-region')

const violationRows = (wrapper: VueWrapper) => wrapper.findAll('.diag-violation')

const recordRows = (wrapper: VueWrapper) => wrapper.findAll('.diag-record')

/** A hidden-able body claim by its catalog label (the loading and
 * the empty lines render `:hidden` — a hidden node's text still
 * sits in wrapper.text(), so exclusivity is asserted through
 * VISIBILITY, never through containment). */
const claimByLabel = (wrapper: VueWrapper, key: string) => {
  const label = i18n.global.t(key)
  const claim = wrapper.findAll('.diag-state').find((candidate) => candidate.text() === label)
  if (claim === undefined) throw new Error(`no claim line for ${key}`)
  return claim
}

beforeEach(() => {
  resetMockState(PROFILE)
  pinia = createPinia()
  setActivePinia(pinia)
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

describe('the violations display (DB-017 shown in diagnostics — the AC oracle)', () => {
  it('before any run the section claims nothing: the idle line, no healthy claim', async () => {
    const wrapper = mountSection()
    await flushPromises()
    expect(wrapper.text()).toContain(i18n.global.t('settings.diagnosticsIdle'))
    expect(wrapper.text()).not.toContain(i18n.global.t('settings.diagnosticsHealthy'))
    expect(violationRows(wrapper)).toHaveLength(0)
  })

  it('the served violations render with their facts (the AC oracle)', async () => {
    setMockDbViolations(STAGED)
    const wrapper = mountSection()
    await flushPromises()
    click(wrapper, 'settings.diagnosticsRun')
    await flushPromises()

    const rows = violationRows(wrapper)
    expect(rows).toHaveLength(3)

    // Row 1: the invariant id, the §6.3 rule label, the entity kind
    // and the row id, the detail counts.
    const first = rows[0]!.text()
    expect(first).toContain('DB-010')
    expect(first).toContain('at least one active variant')
    expect(first).toContain('Instruction')
    expect(first).toContain('instr-uuid-1')
    expect(first).toContain('Active variants: 0')
    expect(first).not.toContain('Project:')

    // Row 2: the scoped project line names the project id.
    const second = rows[1]!.text()
    expect(second).toContain('DB-012')
    expect(second).toContain('Assignment')
    expect(second).toContain('proj-1/instr-2')
    expect(second).toContain('Project: proj-1')
    expect(second).toContain('var-uuid-9')

    // Row 3: the marker literal rides the fact (a D-19 constant, not
    // stored text — SEC-008 allowed class).
    const third = rows[2]!.text()
    expect(third).toContain('DB-016')
    expect(third).toContain('Line 4')
    expect(third).toContain('<!-- EUNOMIASYNC:BEGIN -->')
  })

  it('the healthy sweep answers the honest empty state (no fabricated claim)', async () => {
    const wrapper = mountSection()
    await flushPromises()
    click(wrapper, 'settings.diagnosticsRun')
    await flushPromises()
    expect(wrapper.text()).toContain(i18n.global.t('settings.diagnosticsHealthy'))
    expect(wrapper.text()).not.toContain(i18n.global.t('settings.diagnosticsIdle'))
    expect(violationRows(wrapper)).toHaveLength(0)
  })

  it('the latest run verdict replaces the previous one', async () => {
    setMockDbViolations(STAGED)
    const wrapper = mountSection()
    await flushPromises()
    click(wrapper, 'settings.diagnosticsRun')
    await flushPromises()
    expect(violationRows(wrapper)).toHaveLength(3)

    setMockDbViolations([])
    click(wrapper, 'settings.diagnosticsRun')
    await flushPromises()
    expect(violationRows(wrapper)).toHaveLength(0)
    expect(wrapper.text()).toContain(i18n.global.t('settings.diagnosticsHealthy'))
  })

  it('the refusal envelope renders in the section region; a fresh run clears it', async () => {
    const spy = vi.spyOn(ipc.commands, 'dbVerify').mockRejectedValueOnce(NO_DATABASE_ENVELOPE)
    const wrapper = mountSection()
    await flushPromises()
    click(wrapper, 'settings.diagnosticsRun')
    await flushPromises()

    // The envelope region: the section context line names the failed
    // check; the body keeps the idle claim (no healthy claim over a
    // refused run).
    expect(region(wrapper).exists()).toBe(true)
    expect(region(wrapper).text()).toContain(
      i18n.global.t('settings.error.diagnosticsCheckContext'),
    )
    expect(wrapper.text()).toContain(i18n.global.t('settings.diagnosticsIdle'))
    expect(wrapper.text()).not.toContain(i18n.global.t('settings.diagnosticsHealthy'))

    // The fresh ask clears the stale refusal (the D-317 posture) and
    // the honest answer lands (the spy was one-shot; the healthy mock
    // world answers through the original).
    spy.mockRestore()
    click(wrapper, 'settings.diagnosticsRun')
    await flushPromises()
    expect(region(wrapper).exists()).toBe(false)
    expect(wrapper.text()).toContain(i18n.global.t('settings.diagnosticsHealthy'))
  })

  it('a rejection that is not the §7.10 envelope marks nothing (the quiet posture)', async () => {
    vi.spyOn(ipc.commands, 'dbVerify').mockRejectedValueOnce(new Error('not an envelope'))
    const wrapper = mountSection()
    await flushPromises()
    click(wrapper, 'settings.diagnosticsRun')
    await flushPromises()
    expect(region(wrapper).exists()).toBe(false)
    expect(wrapper.text()).toContain(i18n.global.t('settings.diagnosticsIdle'))
    // The section stays usable: the next honest run answers.
    click(wrapper, 'settings.diagnosticsRun')
    await flushPromises()
    expect(wrapper.text()).toContain(i18n.global.t('settings.diagnosticsHealthy'))
  })

  it('one send in flight: the button rests announced and focusable, a second click sends nothing', async () => {
    let release: ((value: DbVerifyViolationWire[]) => void) | undefined
    const gate = new Promise<DbVerifyViolationWire[]>((resolve) => {
      release = resolve
    })
    const spy = vi.spyOn(ipc.commands, 'dbVerify').mockReturnValueOnce(gate)
    const wrapper = mountSection()
    await flushPromises()

    // TWO clicks in the SAME tick: the announcement has not patched
    // yet (Vue patches on the next tick), so the second activation
    // reaches runCheck — the send in flight, not any attribute, is
    // what refuses it. This is the latch's real protection window.
    const runElement = buttonByKey(wrapper, 'settings.diagnosticsRun').element
    if (!(runElement instanceof HTMLButtonElement)) throw new Error('the run control is gone')
    runElement.click()
    runElement.click()
    await flushPromises()
    expect(spy).toHaveBeenCalledTimes(1)
    // The rest holds during the flight as the ANNOUNCED state, never
    // the native disable (T-507/D-447, the D-437 idiom): the
    // `disabled` property stays FALSE — the focusability fact per
    // HTML (a disabled control is barred from focus, and the browser
    // drops the focused position to body; happy-dom does not simulate
    // the move, so the focusability oracle is the property/attribute
    // pair where the platform defines it) — while `aria-disabled`
    // announces the state and the dim class renders it (the T-433
    // pin shape; replanting the native :disabled reddens this).
    expect(runElement.disabled).toBe(false)
    expect(runElement.getAttribute('aria-disabled')).toBe('true')
    expect(runElement.classList.contains('btn-resting')).toBe(true)

    // The rest follows once the flight settles (the attribute and the
    // class lift, the property stays false — happy-dom leaves no
    // stale `aria-disabled` behind) and a settled world answers.
    release?.([])
    await flushPromises()
    const runButton = buttonByKey(wrapper, 'settings.diagnosticsRun')
    expect(runButton.attributes('aria-disabled')).toBeUndefined()
    expect(runButton.classes('btn-resting')).toBe(false)
    expect(wrapper.text()).toContain(i18n.global.t('settings.diagnosticsHealthy'))
  })

  it('a refused run hides the stale verdict; the refusal is the newest fact', async () => {
    const wrapper = mountSection()
    await flushPromises()
    // The healthy first run establishes the verdict.
    click(wrapper, 'settings.diagnosticsRun')
    await flushPromises()
    expect(wrapper.text()).toContain(i18n.global.t('settings.diagnosticsHealthy'))

    // The refused second run: the region speaks and the stale
    // "No invariant violations found." stands down (the round-1 P3-5
    // fix — a stale claim beside a refusal reads as THIS run answer).
    vi.spyOn(ipc.commands, 'dbVerify').mockRejectedValueOnce(NO_DATABASE_ENVELOPE)
    click(wrapper, 'settings.diagnosticsRun')
    await flushPromises()
    expect(region(wrapper).exists()).toBe(true)
    const healthy = wrapper
      .findAll('.diag-state')
      .find((candidate) => candidate.text() === i18n.global.t('settings.diagnosticsHealthy'))
    expect(healthy).toBeUndefined()

    // The honest retry re-establishes the verdict.
    click(wrapper, 'settings.diagnosticsRun')
    await flushPromises()
    expect(wrapper.text()).toContain(i18n.global.t('settings.diagnosticsHealthy'))
  })

  it('the raw degradation renders in the section: unknown ids, a foreign kind, no detail', async () => {
    setMockDbViolations([
      // Outside every vocabulary, no detail: the raw strings render,
      // no fact line is fabricated.
      {
        invariant: 'DB-099',
        entity_type: 'exclusion',
        entity_id: 'row-x',
        project_id: null,
        detail: null,
      },
      // DB-011 position sentence renders in the DOM (the audit
      // DB-011 arm), on the sweep HEADING entity (the producer truth:
      // db_verify.rs's `db_011` kind arm).
      {
        invariant: 'DB-011',
        entity_type: 'heading',
        entity_id: 'head-1',
        project_id: null,
        detail: { kind: 'position', position: 7, expected: 3 },
      },
    ])
    const wrapper = mountSection()
    await flushPromises()
    click(wrapper, 'settings.diagnosticsRun')
    await flushPromises()
    const rows = violationRows(wrapper)
    expect(rows).toHaveLength(2)
    const degraded = rows[0]!.text()
    expect(degraded).toContain('DB-099')
    expect(degraded).toContain('exclusion')
    expect(degraded).not.toContain('Heading')
    const positioned = rows[1]!.text()
    expect(positioned).toContain('DB-011')
    expect(positioned).toContain('Heading')
    expect(positioned).toContain('head-1')
    expect(positioned).toContain('7')
    expect(positioned).toContain('3')
  })
})

describe('the diagnostic records (the LOG-005 diagnostic half)', () => {
  it('the at-rest query carries the explicit opt-in and the wire page shape', async () => {
    const probe = vi.spyOn(ipc.commands, 'activityList')
    mountSection()
    await flushPromises()
    expect(probe).toHaveBeenCalledTimes(1)
    const query = probe.mock.calls[0]?.[0]
    expect(query).toBeDefined()
    expect(query?.include_diagnostic).toBe(true)
    expect(query?.limit).toBe(500)
    expect(query?.offset).toBe(0)
    expect(query?.from_ts).toBeNull()
    expect(query?.to_ts).toBeNull()
    expect(query?.project_id).toBeNull()
    expect(query?.actions).toBeNull()
    expect(query?.result).toBeNull()
  })

  it('only diagnostic-visibility rows render from the opt-in page', async () => {
    mockState().activity = [
      entry(1, { entity_id: 'DB-010/instr-a' }),
      entry(2, { visibility: 'user', action: 'project.added', level: 'info', result: 'ok' }),
      entry(3, { entity_id: 'DB-012/proj-1/instr-b' }),
      entry(4, { visibility: 'user', action: 'sync.run_finished', level: 'info', result: 'ok' }),
      entry(5, { visibility: 'user', action: 'backup.created', level: 'info', result: 'ok' }),
    ]
    const wrapper = mountSection()
    await flushPromises()
    const rows = recordRows(wrapper)
    expect(rows).toHaveLength(2)
    expect(wrapper.text()).toContain('DB-010/instr-a')
    expect(wrapper.text()).toContain('DB-012/proj-1/instr-b')
    expect(wrapper.text()).not.toContain('project.added')
    expect(wrapper.text()).not.toContain('Project added')
  })

  it('the row label composes through the shared mapper; the compound id renders', async () => {
    mockState().activity = [entry(7, { entity_id: 'DB-015/proj-9' })]
    const wrapper = mountSection()
    await flushPromises()
    const row = recordRows(wrapper)[0]!
    // The producer action label (error.reported) resolves through the
    // activity catalog the shared mapper feeds.
    expect(row.text()).toContain('Error reported')
    expect(row.text()).toContain('DB-015/proj-9')
    // The closed result vocabulary chip.
    expect(row.text()).toContain('error')
  })

  it('the loading claim holds until the read settles; the empty claim never overlaps', async () => {
    mockState().activity = []
    let release: ((value: { entries: ActivityEntryWire[]; total: number }) => void) | undefined
    const gate = new Promise<{ entries: ActivityEntryWire[]; total: number }>((resolve) => {
      release = resolve
    })
    vi.spyOn(ipc.commands, 'activityList').mockReturnValueOnce(gate)
    const wrapper = mountSection()
    await flushPromises()
    const loading = wrapper.find('.diag-state[aria-live="polite"]')
    expect(loading.text()).toContain(i18n.global.t('settings.diagnosticsRecordsLoading'))
    expect(claimByLabel(wrapper, 'settings.diagnosticsRecordsEmpty').isVisible()).toBe(false)

    release?.({ entries: [], total: 0 })
    await flushPromises()
    expect(wrapper.text()).toContain(i18n.global.t('settings.diagnosticsRecordsEmpty'))
    expect(loading.isVisible()).toBe(false)
  })

  it('the failed read renders the envelope and no empty claim', async () => {
    mockState().activity = []
    vi.spyOn(ipc.commands, 'activityList').mockRejectedValueOnce(PLAIN_ENVELOPE)
    const wrapper = mountSection()
    await flushPromises()
    expect(region(wrapper).exists()).toBe(true)
    expect(region(wrapper).text()).toContain(
      i18n.global.t('settings.error.diagnosticsRecordsContext'),
    )
    expect(claimByLabel(wrapper, 'settings.diagnosticsRecordsEmpty').isVisible()).toBe(false)
  })

  it('a non-envelope rejection of the records read marks nothing', async () => {
    mockState().activity = []
    vi.spyOn(ipc.commands, 'activityList').mockRejectedValueOnce(new Error('not an envelope'))
    const wrapper = mountSection()
    await flushPromises()
    expect(region(wrapper).exists()).toBe(false)
    expect(claimByLabel(wrapper, 'settings.diagnosticsRecordsEmpty').isVisible()).toBe(false)
  })

  it('the truncation honesty keys on the page fill, never on the wire total', async () => {
    // A filled page (the wire maximum of rows): the notice names the
    // served count and the fact that more may exist.
    const page: ActivityEntryWire[] = Array.from({ length: 500 }, (_, index) =>
      entry(index + 1, { entity_id: `DB-010/row-${index + 1}` }),
    )
    mockState().activity = page
    let wrapper = mountSection()
    await flushPromises()
    expect(wrapper.find('.diag-more').exists()).toBe(true)
    expect(wrapper.find('.diag-more').text()).toContain('500')
    wrapper.unmount()

    // The total-only distinguisher (the round-1 P2-2 fix): a stubbed
    // answer whose total diverges from the page — a shape the real
    // wire cannot carry at offset 0 (an unfilled page always has
    // total === served), which is exactly why the posture must key on
    // the PAGE FILL and not on the meta. A total-keyed mutant renders
    // the notice here; the page-fill code does not.
    vi.spyOn(ipc.commands, 'activityList').mockResolvedValueOnce({
      entries: [entry(1, { entity_id: 'DB-010/row-1' })],
      total: 9999,
    })
    wrapper = mountSection()
    await flushPromises()
    expect(recordRows(wrapper)).toHaveLength(1)
    expect(wrapper.find('.diag-more').exists()).toBe(false)
  })

  it('a filled page with zero diagnostic rows: the notice alone speaks, no empty claim', async () => {
    // The common busy-journal shape (the round-1 P2-1 fix): the
    // unfiltered opt-in page filled by user entries — "No diagnostic
    // records yet." would be a claim about the whole journal; the
    // page-scoped notice is the honest sentence.
    const page: ActivityEntryWire[] = Array.from({ length: 500 }, (_, index) =>
      entry(index + 1, {
        visibility: 'user',
        action: 'project.added',
        level: 'info',
        result: 'ok',
      }),
    )
    mockState().activity = page
    const wrapper = mountSection()
    await flushPromises()
    expect(recordRows(wrapper)).toHaveLength(0)
    expect(claimByLabel(wrapper, 'settings.diagnosticsRecordsEmpty').isVisible()).toBe(false)
    const notice = wrapper.find('.diag-more')
    expect(notice.exists()).toBe(true)
    expect(notice.text()).toContain('0')
  })

  it('a failed re-read after a filled page stands the notice down (the region speaks)', async () => {
    // The first read fills the page; the completed check's re-read
    // refuses. The notice must not describe a list that is no longer
    // on screen (the round-1 P2-1 fix, second half). A refused run
    // never re-reads (the run threw before the re-read), so the run
    // here completes and the JOURNAL read is the refused arm.
    const page: ActivityEntryWire[] = Array.from({ length: 500 }, (_, index) =>
      entry(index + 1, { entity_id: `DB-010/row-${index + 1}` }),
    )
    mockState().activity = page
    const wrapper = mountSection()
    await flushPromises()
    expect(wrapper.find('.diag-more').exists()).toBe(true)
    vi.spyOn(ipc.commands, 'activityList').mockRejectedValueOnce(PLAIN_ENVELOPE)
    vi.spyOn(ipc.commands, 'dbVerify').mockResolvedValueOnce([])
    click(wrapper, 'settings.diagnosticsRun')
    await flushPromises()
    // The check's own answer rendered (a healthy sweep), the records
    // read refused: the notice stands down, the region carries the
    // journal envelope, and no empty claim replaces the list.
    expect(wrapper.find('.diag-more').exists()).toBe(false)
    expect(region(wrapper).text()).toContain(
      i18n.global.t('settings.error.diagnosticsRecordsContext'),
    )
    expect(claimByLabel(wrapper, 'settings.diagnosticsRecordsEmpty').isVisible()).toBe(false)
  })

  it('a completed check re-reads the journal (new entries may have landed)', async () => {
    const probe = vi.spyOn(ipc.commands, 'activityList')
    const wrapper = mountSection()
    await flushPromises()
    expect(probe).toHaveBeenCalledTimes(1)
    click(wrapper, 'settings.diagnosticsRun')
    await flushPromises()
    expect(probe).toHaveBeenCalledTimes(2)
  })

  it('a superseded records answer installs nothing (the generation gate)', async () => {
    // The mount read hangs in a gate; the completed check's re-read
    // passes through to the REAL mock (world A); then the gate
    // releases an OLDER world (B). The newer answer must win — the
    // stale install would resurrect rows the section outlived
    // (the round-2 P3-3 fix: the gate was correct but unpinned).
    mockState().activity = [entry(1, { entity_id: 'DB-010/world-A' })]
    let release: ((value: { entries: ActivityEntryWire[]; total: number }) => void) | undefined
    const gate = new Promise<{ entries: ActivityEntryWire[]; total: number }>((resolve) => {
      release = resolve
    })
    vi.spyOn(ipc.commands, 'activityList').mockReturnValueOnce(gate)
    // The later calls (the re-read) pass through to the real mock.
    const wrapper = mountSection()
    await flushPromises()
    expect(recordRows(wrapper)).toHaveLength(0) // the gate holds: no claim lands
    expect(claimByLabel(wrapper, 'settings.diagnosticsRecordsEmpty').isVisible()).toBe(false)

    click(wrapper, 'settings.diagnosticsRun')
    await flushPromises()
    // The re-read's answer (world A, through the real mock) rendered.
    expect(recordRows(wrapper)).toHaveLength(1)
    expect(wrapper.text()).toContain('DB-010/world-A')

    // The stale gate releases LAST: the generation gate discards it.
    release?.({
      entries: [
        entry(2, { entity_id: 'DB-010/stale-1' }),
        entry(3, { entity_id: 'DB-010/stale-2' }),
      ],
      total: 2,
    })
    await flushPromises()
    expect(recordRows(wrapper)).toHaveLength(1)
    expect(wrapper.text()).toContain('DB-010/world-A')
    expect(wrapper.text()).not.toContain('DB-010/stale-1')
    expect(wrapper.text()).not.toContain('DB-010/stale-2')
  })
})

describe('the violation project names (T-428, D-383 readings 5–6; all-states T-470/D-422)', () => {
  /** Runs the check over the staged violations and answers the first
   * violation row's text. */
  async function firstViolationRow(
    staged: DbVerifyViolationWire[],
  ): Promise<ReturnType<VueWrapper['find']>> {
    setMockDbViolations(staged)
    const wrapper = mountSection()
    await flushPromises()
    click(wrapper, 'settings.diagnosticsRun')
    await flushPromises()
    return wrapper.find('.diag-violation')
  }

  it('a violation whose project the store holds renders the resolved name on both sites', async () => {
    const projects = useProjectsStore()
    await projects.load()
    const named = mockState().projects.find((candidate) => candidate.state === 'active')!
    const row = (
      await firstViolationRow([
        {
          invariant: 'DB-014',
          entity_type: 'project',
          entity_id: named.id,
          project_id: named.id,
          detail: { kind: 'archivedAtMismatch', on_active: true },
        },
      ])
    ).text()
    // The scoped project line names the project; the project-typed
    // entity id resolves to the same name (both render sites,
    // reading 6).
    expect(row).toContain(`Project: ${named.name}`)
    expect(row).toContain(named.name)
    expect(row).not.toContain(named.id)
  })

  it('a project id the store does not hold degrades to the raw id, both sites', async () => {
    // The deleted-entity case: today's raw form, verbatim.
    const row = await firstViolationRow([
      {
        invariant: 'DB-014',
        entity_type: 'project',
        entity_id: 'deleted-uuid',
        project_id: 'deleted-uuid',
        detail: { kind: 'archivedAtMismatch', on_active: true },
      },
    ])
    expect(row.text()).toContain('Project: deleted-uuid')
    // The entity site keeps the CODE face for the raw id (the
    // plain-text arm renders resolved names only) — pinned through
    // the element, so a regression that renders nothing there instead
    // of the raw id reddens too (the round-1 audit nit).
    const rawCode = row.find('code')
    expect(rawCode.exists()).toBe(true)
    expect(rawCode.text()).toBe('deleted-uuid')
  })

  it('an archived project resolves to its name, both sites, with no store priming (the all-states snapshot)', async () => {
    // T-470/D-422's own oracle: the section's snapshot spans the
    // store's archived rows too, so the DB-014/DB-015 subject family
    // resolves like any active project (the degradation is left for
    // truly unknown ids). The test primes NO store read: the
    // section's mount trigger (loadArchived, D-422 reading 1) is the
    // production path — a regression that drops the trigger or the
    // archived half reddens here.
    const archived = mockState().projects.find((candidate) => candidate.state === 'archived')!
    const row = await firstViolationRow([
      {
        invariant: 'DB-014',
        entity_type: 'project',
        entity_id: archived.id,
        project_id: archived.id,
        detail: { kind: 'archivedAtMismatch', on_active: false },
      },
    ])
    expect(row.text()).toContain(`Project: ${archived.name}`)
    // The entity site is pinned through its own span — a bare
    // `toContain(name)` would be subsumed by the project line above
    // (the round-2 audit): the resolved name renders PLAIN there, so
    // the code face must be gone once the snapshot carries the id.
    const entity = row.find('.diag-violation-entity')
    expect(entity.text()).toContain(archived.name)
    expect(entity.find('code').exists()).toBe(false)
    expect(row.text()).not.toContain(archived.id)
  })

  it('an id both lists hold (the mid-restore overlap) resolves to the ACTIVE fact', async () => {
    // D-422 reading 2's ruled order, pinned — by POSITION, not by
    // freshness: the store's restore flow reloads the ACTIVE columns
    // first and filters the archived list second, so one render can
    // hold the same id in BOTH lists, and the ruled winner is the
    // ACTIVE list by being LAST in the merge. This world's
    // chronology is deliberately inverted (the archived read lands
    // after the move-and-rename, so the archived fact is the FRESHER
    // one here): the section's own mount read re-synchronizes
    // `archived` with the mock world, so the only overlap a component
    // test can hold has the archived side fresher — the pin proves
    // the ruled positional winner anyway; swapping the spread order
    // reddens it alone. (The round-2 audit: the names differ only
    // when a rename landed between the two REAL store reads — no
    // hand-written store state.)
    const projects = useProjectsStore()
    const moved = mockState().projects.find((candidate) => candidate.state === 'active')!
    const activeName = moved.name
    await projects.load()
    moved.state = 'archived'
    moved.name = `${activeName} renamed`
    await projects.loadArchived()
    const row = await firstViolationRow([
      {
        invariant: 'DB-014',
        entity_type: 'project',
        entity_id: moved.id,
        project_id: moved.id,
        detail: { kind: 'archivedAtMismatch', on_active: false },
      },
    ])
    expect(row.text()).toContain(`Project: ${activeName}`)
    // The entity site through its own span (the subsumption lesson of
    // the round-2 audit): the name renders plain, no code face.
    const entity = row.find('.diag-violation-entity')
    expect(entity.text()).toContain(activeName)
    expect(entity.find('code').exists()).toBe(false)
    expect(row.text()).not.toContain(`${activeName} renamed`)
    expect(row.text()).not.toContain(moved.id)
  })

  it('a non-project entity id stays raw even when the store holds names', async () => {
    // Reading 6's scope line: the card names project ids only; the
    // instruction/variant/heading ids stay the identifiers they are.
    const projects = useProjectsStore()
    await projects.load()
    const row = (
      await firstViolationRow([
        {
          invariant: 'DB-010',
          entity_type: 'instruction',
          entity_id: 'instr-uuid-9',
          project_id: null,
          detail: null,
        },
      ])
    ).text()
    expect(row).toContain('instr-uuid-9')
    expect(row).not.toContain('Project:')
  })
})

describe('the record names (T-469: the same snapshot the violations display reads)', () => {
  it('a record whose project the store holds labels itself with the name', async () => {
    // The fixture rides a diagnostic-visibility entity-bearing row: the
    // records list is the diagnostic half of the journal, and this pin
    // is the snapshot's wiring (the producer mix is the wire's own
    // business). The row keeps its two-part display by design (D-302):
    // the named label here, the raw id in the code line beside it.
    const projects = useProjectsStore()
    await projects.load()
    const named = mockState().projects.find((candidate) => candidate.state === 'active')!
    mockState().activity = [
      entry(9, {
        action: 'project.added',
        level: 'info',
        result: 'ok',
        entity_type: 'project',
        entity_id: named.id,
      }),
    ]
    const wrapper = mountSection()
    await flushPromises()
    const row = recordRows(wrapper)[0]!
    expect(row.find('.diag-record-label').text()).toContain(named.name)
    expect(row.text()).toContain(named.id)
  })

  it('an unresolvable project id keeps the plain label and the raw id (the honest degradation)', async () => {
    const projects = useProjectsStore()
    await projects.load()
    mockState().activity = [
      entry(10, {
        action: 'project.added',
        level: 'info',
        result: 'ok',
        entity_type: 'project',
        entity_id: 'deleted-uuid',
      }),
    ]
    const wrapper = mountSection()
    await flushPromises()
    const row = recordRows(wrapper)[0]!
    const label = row.find('.diag-record-label').text()
    expect(label).toBe(i18n.global.t('activity.action.projectAdded'))
    expect(label).not.toContain('deleted-uuid')
    // The degraded arm keeps the two-part display too: the raw id line
    // renders beside the plain label (D-302) — a regression that
    // suppressed it reddens here.
    expect(row.text()).toContain('deleted-uuid')
  })
})

describe('the violation names across the four kinds (T-471: the library snapshot)', () => {
  /** Runs the check over the staged violations and answers every
   * violation row. */
  async function violationRowsFor(
    staged: DbVerifyViolationWire[],
  ): Promise<ReturnType<VueWrapper['findAll']>> {
    setMockDbViolations(staged)
    const wrapper = mountSection()
    await flushPromises()
    click(wrapper, 'settings.diagnosticsRun')
    await flushPromises()
    return wrapper.findAll('.diag-violation')
  }

  it('the instruction/variant/heading ids resolve through the library snapshot; an unknown id stays raw', async () => {
    // The shared PROFILE carries no headings — this describe's world
    // grows one (the resolution pins need all three library kinds).
    resetMockState({ ...PROFILE, headings: 1 })
    const projects = useProjectsStore()
    await projects.load()
    const library = useLibraryStore()
    await library.load()
    const instruction = library.rows.find(
      (row): row is LibraryInstructionRow => row.kind === 'instruction',
    )!
    const heading = library.rows.find((row): row is LibraryHeadingRow => row.kind === 'heading')!
    const variant = instruction.variants[0]!
    const named = mockState().projects.find((candidate) => candidate.state === 'active')!
    const rows = await violationRowsFor([
      {
        invariant: 'DB-010',
        entity_type: 'instruction',
        entity_id: instruction.id,
        project_id: null,
        detail: null,
      },
      {
        invariant: 'DB-010',
        entity_type: 'variant',
        entity_id: variant.id,
        project_id: null,
        detail: null,
      },
      {
        invariant: 'DB-010',
        entity_type: 'heading',
        entity_id: heading.id,
        project_id: null,
        detail: null,
      },
      {
        invariant: 'DB-010',
        entity_type: 'project',
        entity_id: named.id,
        project_id: null,
        detail: null,
      },
      {
        invariant: 'DB-010',
        entity_type: 'variant',
        entity_id: 'unknown-variant-id',
        project_id: null,
        detail: null,
      },
    ])
    expect(rows).toHaveLength(5)
    // The resolved names render as plain text; the raw ids are gone.
    expect(rows[0]!.text()).toContain(instruction.title)
    expect(rows[0]!.text()).not.toContain(instruction.id)
    expect(rows[1]!.text()).toContain(variant.name)
    expect(rows[1]!.text()).not.toContain(variant.id)
    expect(rows[2]!.text()).toContain(heading.title)
    expect(rows[2]!.text()).not.toContain(heading.id)
    expect(rows[3]!.text()).toContain(named.name)
    // The honest degradation: an id no snapshot carries stays the raw
    // code face (reading 6's own arm, unchanged).
    expect(rows[4]!.text()).toContain('unknown-variant-id')
  })

  it('the snapshot is the wiring: dropping the library names degrades the rows to raw ids', async () => {
    // The mutation arm (rule 4) staged as its own pin: with the
    // library rows absent the same ids answer the raw code face —
    // the resolver routes, it never fabricates. The world grows the
    // heading too (the shared PROFILE carries none).
    resetMockState({ ...PROFILE, headings: 1 })
    const projects = useProjectsStore()
    await projects.load()
    const library = useLibraryStore()
    await library.load()
    const instruction = library.rows.find(
      (row): row is LibraryInstructionRow => row.kind === 'instruction',
    )!
    const rows = await violationRowsFor([
      {
        invariant: 'DB-010',
        entity_type: 'instruction',
        entity_id: instruction.id,
        project_id: null,
        detail: null,
      },
    ])
    expect(rows[0]!.text()).toContain(instruction.title)

    library.rows = []
    await flushPromises()
    expect(rows[0]!.text()).toContain(instruction.id)
    expect(rows[0]!.text()).not.toContain(instruction.title)
  })
})

describe('the logs folder and the SEC-008 reminder (the AC oracle)', () => {
  it('the reminder renders persistently at rest, before any click', () => {
    const wrapper = mountSection()
    // SEC-008 two halves, as the family catalog carries them.
    expect(wrapper.text()).toContain('the log files contain file paths')
    expect(wrapper.text()).toContain('Instruction text and file content never go into the logs')
    // The placement copy names where the files actually live (the
    // data folder logs subfolder — lib.rs:850).
    expect(wrapper.text()).toContain('logs subfolder')
  })

  it('the opener dials app_open_data_folder immediately — never confirmed', async () => {
    const spy = vi.spyOn(ipc.commands, 'appOpenDataFolder')
    const wrapper = mountSection()
    await flushPromises()
    click(wrapper, 'settings.diagnosticsOpenLogs')
    await flushPromises()
    expect(spy).toHaveBeenCalledTimes(1)
    expect(region(wrapper).exists()).toBe(false)
  })

  it('the opener refusal renders the envelope in the section region', async () => {
    vi.spyOn(ipc.commands, 'appOpenDataFolder').mockRejectedValueOnce(OPENER_ENVELOPE)
    const wrapper = mountSection()
    await flushPromises()
    click(wrapper, 'settings.diagnosticsOpenLogs')
    await flushPromises()
    expect(region(wrapper).exists()).toBe(true)
    expect(region(wrapper).text()).toContain(
      i18n.global.t('settings.error.diagnosticsOpenerContext'),
    )
    // The reminder survives the refusal (persistent copy, not a
    // transient state).
    expect(wrapper.text()).toContain('the log files contain file paths')
  })

  it('a successful retry clears the stale refusal; an off-contract one never erases', async () => {
    const spy = vi.spyOn(ipc.commands, 'appOpenDataFolder')
    spy.mockRejectedValueOnce(OPENER_ENVELOPE)
    const wrapper = mountSection()
    await flushPromises()
    click(wrapper, 'settings.diagnosticsOpenLogs')
    await flushPromises()
    expect(region(wrapper).exists()).toBe(true)

    // The resolved open is the newer fact: the stale refusal clears
    // (the round-1 P3-6 fix — the successful open proves the surface
    // works now).
    spy.mockResolvedValueOnce(null)
    click(wrapper, 'settings.diagnosticsOpenLogs')
    await flushPromises()
    expect(region(wrapper).exists()).toBe(false)

    // The erase protection still holds: a refusal rendered, then an
    // off-contract rejection changes nothing (the T-219 round-2
    // posture).
    spy.mockRejectedValueOnce(OPENER_ENVELOPE)
    click(wrapper, 'settings.diagnosticsOpenLogs')
    await flushPromises()
    expect(region(wrapper).exists()).toBe(true)
    spy.mockRejectedValueOnce(new Error('not an envelope'))
    click(wrapper, 'settings.diagnosticsOpenLogs')
    await flushPromises()
    expect(region(wrapper).exists()).toBe(true)
    expect(region(wrapper).text()).toContain(
      i18n.global.t('settings.error.diagnosticsOpenerContext'),
    )
  })
})
