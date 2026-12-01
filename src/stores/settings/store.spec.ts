// The settings store's unit spec (T-156; the card's done-when: "юнит-
// тесты store на моках"). Vitest runs against the mock IPC backend
// (vite.config.ts's env), so `ipc.commands` IS the mock here.
//
// The oracles: the §6.5 defaults object hand-transcribed in the mapper
// spec's shape (the store's fresh-world answer must equal it), the
// wire's refusal triples (commands.rs `validated_settings_changes` /
// `rejected_setting` — the empty list and the duplicate key, driven
// through the seam DIRECTLY so both layers state the same contract
// literal), and the T-153/T-154/T-155 gate pins (the canned-answer
// overlap shape).
//
// The spy discipline (the D-272 trap): every spy whose implementation
// CALLS THROUGH to the real command captures the ORIGINAL before
// spyOn, and the gate's continuation calls that captured original —
// never the mocked property (the self-re-entering mockImplementation
// is an endless microtask chain). Plain rejection/resolution spies
// call through to nothing and capture nothing.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ipc } from '../../ipc'
import type { SettingItem } from '../../ipc/contract'
import { mockAppError } from '../../ipc/mock/errors'
import { mockCommands } from '../../ipc/mock/commands'
import { mockState, resetMockState } from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'
import { useSettingsStore, type SaveOutcome } from './store'
import type { Settings } from './types'

/** Any small world: the settings family does not read the fixtures. */
const PROFILE: FixtureProfile = {
  seed: 21,
  projects: 2,
  instructions: 1,
  headings: 0,
  assignments: 1,
  archivedProjects: 0,
  variantsPerInstruction: 1,
  exclusions: 0,
}

/** The §6.5 defaults, hand-transcribed from the spec table (the store
 * spec's own copy of the mapper spec's oracle — never derived through
 * the production mapper or the mock's fixture list). */
const SPEC_DEFAULTS: Settings = {
  default: {
    scheme: 'A',
    baseName: 'AGENTS.md',
    extraLocal: false,
    extraLocalPos: 'end',
    extraProject: false,
    extraProjectPos: 'end',
  },
  backup: { retention: 10 },
  sync: { skipIdentical: true },
  scan: {
    maxDepth: 6,
    excludeNames: ['node_modules', 'vendor', '.git', 'dist', 'build', 'target', '.venv'],
  },
  history: { maxRevisions: 200 },
  log: { maxEntries: 10000, maxDays: 180 },
  ui: { language: 'en', treeCollapse: [] },
  update: { checkOnStart: true },
}

/** The refusal envelope's asserted shape (the mock's AppErrorWire). */
type AppErrorShape = {
  code: string
  message_key: string
  params: Record<string, string>
  details: unknown
}

/** The `settings_set` changes-list element's asserted shape. */
type SettingChangeShape = { key: string; value: string }

/** The empty-save refusal's exact triple (commands.rs
 * `validated_settings_changes` → `rejected_setting`). */
const EMPTY_CHANGES_WIRE: AppErrorShape = {
  code: 'E_VALIDATION',
  message_key: 'errors.validation',
  params: { key: 'changes', value: '', reason: 'at least one change is required' },
  details: null,
}

/** Mutates one mock setting row directly (the §5.7 posture: the tests
 * own the world's facts). */
function setMockSetting(key: string, value: string): void {
  const row = mockState().settings.find((item) => item.key === key)
  if (!row) throw new Error(`mock world has no setting ${key}`)
  row.value = value
}

/** A `Settings` copy with one group overridden (the save driver). The
 * overrides are group-partial: every present group merges over `base`. */
type SettingsOverrides = {
  default?: Partial<Settings['default']>
  backup?: Partial<Settings['backup']>
  sync?: Partial<Settings['sync']>
  scan?: Partial<Settings['scan']>
  history?: Partial<Settings['history']>
  log?: Partial<Settings['log']>
  ui?: Partial<Settings['ui']>
  update?: Partial<Settings['update']>
}

function nextSettings(base: Settings, overrides: SettingsOverrides): Settings {
  return {
    default: { ...base.default, ...(overrides.default ?? {}) },
    backup: { ...base.backup, ...(overrides.backup ?? {}) },
    sync: { ...base.sync, ...(overrides.sync ?? {}) },
    scan: { ...base.scan, ...(overrides.scan ?? {}) },
    history: { ...base.history, ...(overrides.history ?? {}) },
    log: { ...base.log, ...(overrides.log ?? {}) },
    ui: { ...base.ui, ...(overrides.ui ?? {}) },
    update: { ...base.update, ...(overrides.update ?? {}) },
  }
}

beforeEach(() => {
  setActivePinia(createPinia())
  resetMockState(PROFILE)
})

afterEach(() => {
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------------------
// load
// ---------------------------------------------------------------------------

describe('useSettingsStore.load', () => {
  it('serves nothing honestly before the first settled load', () => {
    const store = useSettingsStore()
    expect(store.values).toBeNull()
    expect(store.loaded).toBe(false)
    expect(store.loadFailed).toBe(false)
    expect(store.loadError).toBeNull()
  })

  it('installs the §6.5 defaults from the fresh mock world', async () => {
    const store = useSettingsStore()
    await store.load()
    expect(store.values).toEqual(SPEC_DEFAULTS)
    expect(store.loaded).toBe(true)
    expect(store.loadFailed).toBe(false)
    expect(store.loadError).toBeNull()
  })

  it('records the envelope and keeps the last good values on a failed read', async () => {
    const store = useSettingsStore()
    await store.load()
    // The world moves AFTER the good load; the failed re-read must not
    // wipe the kept values (the oracle distinguishes keep from wipe:
    // the mutated world would parse 55).
    setMockSetting('backup.retention', '55')
    const rejection = mockAppError('E_DB_CORRUPT', 'error.db.corrupt', {})
    vi.spyOn(ipc.commands, 'settingsGet').mockRejectedValue(rejection)
    await store.load()
    expect(store.loaded).toBe(true)
    expect(store.loadFailed).toBe(true)
    expect(store.loadError).toStrictEqual(rejection)
    expect(store.values?.backup.retention).toBe(10)
  })

  it('marks a non-envelope rejection as a failure without pretending it is one', async () => {
    const store = useSettingsStore()
    vi.spyOn(ipc.commands, 'settingsGet').mockRejectedValue(new Error('boom'))
    await store.load()
    expect(store.loadFailed).toBe(true)
    expect(store.loadError).toBeNull()
  })

  it('does not present a two-field impostor as the envelope — params must hold', async () => {
    const store = useSettingsStore()
    vi.spyOn(ipc.commands, 'settingsGet').mockRejectedValue({
      code: 'E_DB_CORRUPT',
      message_key: 'error.db.corrupt',
    })
    await store.load()
    expect(store.loadFailed).toBe(true)
    expect(store.loadError).toBeNull()
  })

  it('a wire lie in the answer throws loudly instead of disguising itself as a load failure', async () => {
    const store = useSettingsStore()
    vi.spyOn(ipc.commands, 'settingsGet').mockResolvedValue(
      mockState().settings.filter((item) => item.key !== 'ui.language'),
    )
    await expect(store.load()).rejects.toThrow('settings answer is missing: ui.language')
    // The loud throw is a contract bug, not a read failure: the flags
    // stay where they were (the store fabricates no failure envelope).
    expect(store.loadFailed).toBe(false)
    expect(store.loadError).toBeNull()
  })

  it('a read superseded by a newer read installs nothing', async () => {
    const store = useSettingsStore()
    let releaseA!: () => void
    const gateA = new Promise<void>((resolve) => {
      releaseA = resolve
    })
    // A (the gated FIRST call) answers a canned STALE snapshot taken
    // before the world's change; B (ungated) reads LIVE through the
    // captured original — never the mocked property (the D-272 spy
    // trap) — so it serves the changed world. The pin: B installs 55,
    // and A's LATE settle must not revert it to the stale 10.
    const realGet = mockCommands.settingsGet
    const staleAnswer = await realGet()
    let gatedCall = true
    vi.spyOn(ipc.commands, 'settingsGet').mockImplementation(() => {
      if (gatedCall) {
        gatedCall = false
        return gateA.then(() => staleAnswer.map((item) => ({ ...item }))) as Promise<SettingItem[]>
      }
      return realGet()
    })
    const loadA = store.load()
    setMockSetting('backup.retention', '55')
    await store.load()
    expect(store.values?.backup.retention).toBe(55)
    releaseA()
    await loadA
    // A settles last but is superseded: its stale snapshot must not
    // revert B's install.
    expect(store.values?.backup.retention).toBe(55)
  })

  it('an older read failing after a newer read succeeded marks nothing', async () => {
    const store = useSettingsStore()
    await store.load()
    let releaseA!: () => void
    const gateA = new Promise<void>((resolve) => {
      releaseA = resolve
    })
    // A (the gated FIRST call) is rigged to REJECT when released; B
    // (ungated) reads LIVE through the captured original — never the
    // mocked property (the D-272 spy trap) — and succeeds over the
    // changed world. The pin: B's success stands when A's stale
    // rejection settles — the flags are the newest generation's truth.
    const realGet = mockCommands.settingsGet
    const rejection = mockAppError('E_DB_CORRUPT', 'error.db.corrupt', {})
    let gatedCall = true
    vi.spyOn(ipc.commands, 'settingsGet').mockImplementation(() => {
      if (gatedCall) {
        gatedCall = false
        return gateA.then(() => Promise.reject(rejection)) as Promise<SettingItem[]>
      }
      return realGet()
    })
    const loadA = store.load()
    setMockSetting('backup.retention', '55')
    await store.load()
    expect(store.values?.backup.retention).toBe(55)
    expect(store.loadFailed).toBe(false)
    releaseA()
    await loadA
    expect(store.loadFailed).toBe(false)
    expect(store.loadError).toBeNull()
    expect(store.values?.backup.retention).toBe(55)
  })

  it('a failed load’s failure flags clear when a later load succeeds', async () => {
    const store = useSettingsStore()
    const rejection = mockAppError('E_DB_CORRUPT', 'error.db.corrupt', {})
    vi.spyOn(ipc.commands, 'settingsGet').mockRejectedValueOnce(rejection)
    await store.load()
    expect(store.loaded).toBe(true)
    expect(store.loadFailed).toBe(true)
    expect(store.loadError).toStrictEqual(rejection)
    // The world recovered (the mock reads live again): the successful
    // load is the flags' truth too — a stale envelope must not outlive
    // the recovery.
    setMockSetting('backup.retention', '55')
    await store.load()
    expect(store.loadFailed).toBe(false)
    expect(store.loadError).toBeNull()
    expect(store.values?.backup.retention).toBe(55)
  })
})

// ---------------------------------------------------------------------------
// save — the round trip
// ---------------------------------------------------------------------------

describe('useSettingsStore.save', () => {
  it('saves before the first successful load is the loud wiring bug', async () => {
    const store = useSettingsStore()
    const setSpy = vi.spyOn(ipc.commands, 'settingsSet')
    await expect(
      store.save(nextSettings(SPEC_DEFAULTS, { backup: { retention: 55 } })),
    ).rejects.toThrow('settings save before the first successful load')
    expect(setSpy.mock.calls).toHaveLength(0)
  })

  it('a settled-but-FAILED first load leaves the same guard up — the save still throws', async () => {
    const store = useSettingsStore()
    vi.spyOn(ipc.commands, 'settingsGet').mockRejectedValueOnce(
      mockAppError('E_DB_CORRUPT', 'error.db.corrupt', {}),
    )
    await store.load()
    // The load settled (loaded === true) but did not succeed: values is
    // null, and the save's guard names its truth — no successful load.
    expect(store.loaded).toBe(true)
    expect(store.values).toBeNull()
    const setSpy = vi.spyOn(ipc.commands, 'settingsSet')
    await expect(store.save(nextSettings(SPEC_DEFAULTS, {}))).rejects.toThrow(
      'settings save before the first successful load',
    )
    expect(setSpy.mock.calls).toHaveLength(0)
  })

  it('applies the diff and installs the fresh map — one round trip', async () => {
    const store = useSettingsStore()
    await store.load()
    const outcome = await store.save(
      nextSettings(store.values as Settings, { backup: { retention: 55 } }),
    )
    expect(outcome).toStrictEqual({ ok: true })
    expect(store.values?.backup.retention).toBe(55)
    // The wire's state itself moved (the mock's settings rows are the
    // stand-in for the settings table).
    const row = mockState().settings.find((item) => item.key === 'backup.retention')
    expect(row?.value).toBe('55')
    // And a fresh read confirms convergence (the round trip's promise:
    // the response map IS the applied state).
    await store.load()
    expect(store.values?.backup.retention).toBe(55)
  })

  it('sends only the changed keys, in §6.5 table order', async () => {
    const store = useSettingsStore()
    await store.load()
    const realSet = mockCommands.settingsSet
    let captured: SettingChangeShape[] = []
    vi.spyOn(ipc.commands, 'settingsSet').mockImplementation(async (changes) => {
      captured = changes
      return realSet(changes)
    })
    const outcome = await store.save(
      nextSettings(store.values as Settings, {
        default: { scheme: 'B' },
        log: { maxDays: 30 },
      }),
    )
    expect(outcome).toStrictEqual({ ok: true })
    expect(captured).toStrictEqual([
      { key: 'default.scheme', value: '"B"' },
      { key: 'log.max_days', value: '30' },
    ])
  })

  it('never sends duplicate keys (the wire’s duplicate arm is unreachable from the diff)', async () => {
    const store = useSettingsStore()
    await store.load()
    const realSet = mockCommands.settingsSet
    let captured: SettingChangeShape[] = []
    vi.spyOn(ipc.commands, 'settingsSet').mockImplementation(async (changes) => {
      captured = changes
      return realSet(changes)
    })
    await store.save(
      nextSettings(store.values as Settings, {
        default: { scheme: 'C', extraLocal: true },
        scan: { maxDepth: 15 },
      }),
    )
    expect(captured.length).toBeGreaterThan(0)
    expect(new Set(captured.map((change) => change.key)).size).toBe(captured.length)
  })
})

// ---------------------------------------------------------------------------
// save — the empty-diff pre-empt and the wire's refusal arms
// ---------------------------------------------------------------------------

describe('useSettingsStore.save — the refusal arms', () => {
  it('refuses the empty diff at the seam with the wire’s own envelope — no wire call', async () => {
    const store = useSettingsStore()
    await store.load()
    const setSpy = vi.spyOn(ipc.commands, 'settingsSet')
    const outcome = await store.save(nextSettings(store.values as Settings, {}))
    expect(outcome.ok).toBe(false)
    expect((outcome as SaveOutcome & { ok: false }).error).toStrictEqual(EMPTY_CHANGES_WIRE)
    expect(setSpy.mock.calls).toHaveLength(0)
    // Nothing moved: the values, the flags.
    expect(store.values).toEqual(SPEC_DEFAULTS)
    expect(store.loadFailed).toBe(false)
    expect(store.loadError).toBeNull()
  })

  it('the wire’s empty-list arm answers the same triple the store pre-empts with', async () => {
    // The seam contract pin (the mock's arm is the real command's
    // consistent twin): the store's local refusal and the wire's
    // refusal state the SAME contract literal.
    const store = useSettingsStore()
    await store.load()
    const preempted = await store.save(nextSettings(store.values as Settings, {}))
    const wireRejection = await mockCommands.settingsSet([]).then(
      () => 'resolved',
      (caught: unknown) => caught,
    )
    expect(wireRejection).not.toBe('resolved')
    expect(wireRejection).toStrictEqual((preempted as { ok: false; error: AppErrorShape }).error)
    expect(wireRejection).toStrictEqual(EMPTY_CHANGES_WIRE)
  })

  it('the wire’s duplicate-key arm stays contract-covered through the seam', async () => {
    // The typed diff cannot produce duplicates (one check per unique
    // wire key) — the refusal is the defensive surface behind that
    // invariant, so the arm is driven DIRECTLY, not through the store.
    const rejection = await mockCommands
      .settingsSet([
        { key: 'backup.retention', value: '55' },
        { key: 'backup.retention', value: '66' },
      ])
      .then(
        () => 'resolved',
        (caught: unknown) => caught,
      )
    expect(rejection).toMatchObject({
      code: 'E_VALIDATION',
      params: { key: 'backup.retention', reason: 'the same key appears more than once' },
    })
  })

  it('an out-of-range value is the wire’s refusal; the store state stays (DEF-001)', async () => {
    const store = useSettingsStore()
    await store.load()
    const outcome = await store.save(
      nextSettings(store.values as Settings, { backup: { retention: 500 } }),
    )
    expect(outcome.ok).toBe(false)
    const error = (outcome as { ok: false; error: AppErrorShape }).error
    expect(error?.code).toBe('E_VALIDATION')
    expect(error?.params.key).toBe('backup.retention')
    expect(error?.params.value).toBe('500')
    // The previous value stays (DEF-001: "the previous value stays
    // until it is fixed") — the store state is untouched, and the load
    // flags are not a save refusal's business.
    expect(store.values?.backup.retention).toBe(10)
    expect(store.loadFailed).toBe(false)
    expect(store.loadError).toBeNull()
  })

  it('a non-envelope rejection is a failure without presentation; the state stays', async () => {
    const store = useSettingsStore()
    await store.load()
    vi.spyOn(ipc.commands, 'settingsSet').mockRejectedValue(new Error('boom'))
    const outcome = await store.save(
      nextSettings(store.values as Settings, { backup: { retention: 55 } }),
    )
    expect(outcome).toStrictEqual({ ok: false, error: null })
    expect(store.values?.backup.retention).toBe(10)
  })

  it('a wire lie in the fresh map propagates loudly, not as a refusal', async () => {
    const store = useSettingsStore()
    await store.load()
    // The response map is missing a key: the mapper's loud throw, NOT
    // { ok: false } (the narrowing try spans the await alone).
    vi.spyOn(ipc.commands, 'settingsSet').mockResolvedValue(
      mockState().settings.filter((item) => item.key !== 'ui.language'),
    )
    await expect(
      store.save(nextSettings(store.values as Settings, { backup: { retention: 55 } })),
    ).rejects.toThrow('settings answer is missing: ui.language')
  })
})

// ---------------------------------------------------------------------------
// save — the generation gate
// ---------------------------------------------------------------------------

describe('useSettingsStore.save — the generation gate', () => {
  it('a write supersedes an in-flight read — the read installs nothing', async () => {
    const store = useSettingsStore()
    await store.load()
    let releaseA!: () => void
    const gateA = new Promise<void>((resolve) => {
      releaseA = resolve
    })
    // The read answers a canned STALE snapshot (taken before the save),
    // released only after the save settled — the T-154 rule's pin: the
    // write bumped the gate, so A's install must skip entirely.
    const realGet = mockCommands.settingsGet
    const staleAnswer = await realGet()
    vi.spyOn(ipc.commands, 'settingsGet').mockImplementation(
      () => gateA.then(() => staleAnswer.map((item) => ({ ...item }))) as Promise<SettingItem[]>,
    )
    const loadA = store.load()
    const outcome = await store.save(
      nextSettings(store.values as Settings, { backup: { retention: 55 } }),
    )
    expect(outcome).toStrictEqual({ ok: true })
    releaseA()
    await loadA
    expect(store.values?.backup.retention).toBe(55)
  })

  it('a save superseded by a newer save returns ok and installs nothing', async () => {
    const store = useSettingsStore()
    await store.load()
    let releaseA!: () => void
    const gateA = new Promise<void>((resolve) => {
      releaseA = resolve
    })
    // A's write is gated (the FIRST call); B starts (and bumps) while A
    // holds. The gate's continuation forwards to the ORIGINAL captured
    // before the spy — never the mocked property (the D-272 spy trap).
    const realSet = mockCommands.settingsSet
    let gatedCall = true
    vi.spyOn(ipc.commands, 'settingsSet').mockImplementation((changes) => {
      const apply = () => realSet(changes) as Promise<SettingItem[]>
      if (gatedCall) {
        gatedCall = false
        return gateA.then(apply)
      }
      return apply()
    })
    const saveA = store.save(nextSettings(store.values as Settings, { backup: { retention: 55 } }))
    const outcomeB = await store.save(
      nextSettings(store.values as Settings, { backup: { retention: 66 } }),
    )
    expect(outcomeB).toStrictEqual({ ok: true })
    expect(store.values?.backup.retention).toBe(66)
    releaseA()
    const outcomeA = await saveA
    // A's wire write committed, so ok is honest — but B's newer answer
    // owns the state, and A's response map installs nothing.
    expect(outcomeA).toStrictEqual({ ok: true })
    expect(store.values?.backup.retention).toBe(66)
  })

  it('a save’s success clears the failure flags only under the newest generation', async () => {
    const store = useSettingsStore()
    await store.load()
    let releaseA!: () => void
    const gateA = new Promise<void>((resolve) => {
      releaseA = resolve
    })
    const realSet = mockCommands.settingsSet
    vi.spyOn(ipc.commands, 'settingsSet').mockImplementation(
      (changes) => gateA.then(() => realSet(changes)) as Promise<SettingItem[]>,
    )
    // A (gated, superseded-to-be), then a FAILED load B: B's marks stand
    // while it is the newest generation.
    const saveA = store.save(nextSettings(store.values as Settings, { backup: { retention: 55 } }))
    vi.restoreAllMocks()
    const rejection = mockAppError('E_DB_CORRUPT', 'error.db.corrupt', {})
    vi.spyOn(ipc.commands, 'settingsGet').mockRejectedValue(rejection)
    await store.load()
    expect(store.loadFailed).toBe(true)
    releaseA()
    const outcomeA = await saveA
    // A settles superseded: it must NOT clear B's failure marks.
    expect(outcomeA).toStrictEqual({ ok: true })
    expect(store.loadFailed).toBe(true)
    expect(store.loadError).toStrictEqual(rejection)
    // And the mirror arm: the NEWEST successful save clears them (the
    // stale envelope would otherwise outlive the recovery).
    vi.restoreAllMocks()
    const outcomeB = await store.save(
      nextSettings(store.values as Settings, { backup: { retention: 66 } }),
    )
    expect(outcomeB).toStrictEqual({ ok: true })
    expect(store.loadFailed).toBe(false)
    expect(store.loadError).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// saveTreeCollapse (T-430/D-394)
// ---------------------------------------------------------------------------

describe('useSettingsStore.saveTreeCollapse', () => {
  it('persists the set as the one-key diff and converges on the next read', async () => {
    const store = useSettingsStore()
    await store.load()
    const realSet = mockCommands.settingsSet
    let captured: SettingChangeShape[] = []
    vi.spyOn(ipc.commands, 'settingsSet').mockImplementation(async (changes) => {
      captured = changes
      return realSet(changes)
    })
    const outcome = await store.saveTreeCollapse(['General', 'Deployment'])
    expect(outcome).toStrictEqual({ ok: true })
    // The diff is the ONE key (the ui.language sibling rides along in
    // the composed object but is not in the changes list — the D-304
    // fold discipline's observable half).
    expect(captured).toStrictEqual([{ key: 'ui.tree_collapse', value: '["General","Deployment"]' }])
    // The fresh map installed (the composed ui group is the new truth).
    expect(store.values?.ui.treeCollapse).toEqual(['General', 'Deployment'])
    expect(store.values?.ui.language).toBe('en')
    // The wire's own row moved (the mock's settings rows are the
    // stand-in for the settings table).
    const row = mockState().settings.find((item) => item.key === 'ui.tree_collapse')
    expect(row?.value).toBe('["General","Deployment"]')
    // And a fresh read confirms convergence (the restart's shape).
    await store.load()
    expect(store.values?.ui.treeCollapse).toEqual(['General', 'Deployment'])
  })

  it('refuses an unchanged set at the seam — no wire call', async () => {
    // The adoption echo: the bridge's set replacement with the just-
    // adopted list must not spend a round trip re-sending it.
    const store = useSettingsStore()
    await store.load()
    const setSpy = vi.spyOn(ipc.commands, 'settingsSet')
    const outcome = await store.saveTreeCollapse([])
    expect(outcome).toStrictEqual({ ok: false, error: EMPTY_CHANGES_WIRE })
    expect(setSpy.mock.calls).toHaveLength(0)
  })

  it('skips before the first successful load — no throw, no wire call', async () => {
    // The settled-but-FAILED load leaves values null: the background
    // composer SKIPS (the loud-throw twin stays save()'s own — D-394's
    // write posture), and the set stays session-only.
    const store = useSettingsStore()
    vi.spyOn(ipc.commands, 'settingsGet').mockRejectedValueOnce(
      mockAppError('E_DB_CORRUPT', 'error.db.corrupt', {}),
    )
    await store.load()
    expect(store.values).toBeNull()
    const setSpy = vi.spyOn(ipc.commands, 'settingsSet')
    const outcome = await store.saveTreeCollapse(['General'])
    expect(outcome).toStrictEqual({ ok: false, error: null })
    expect(setSpy.mock.calls).toHaveLength(0)
    expect(store.values).toBeNull()
  })

  it('serializes through the tail: the second dial starts when the first settles', async () => {
    const store = useSettingsStore()
    await store.load()
    let releaseA!: () => void
    const gateA = new Promise<void>((resolve) => {
      releaseA = resolve
    })
    const realSet = mockCommands.settingsSet
    let dialCount = 0
    vi.spyOn(ipc.commands, 'settingsSet').mockImplementation((changes) => {
      dialCount += 1
      if (dialCount === 1) {
        return gateA.then(() => realSet(changes)) as Promise<SettingItem[]>
      }
      return realSet(changes)
    })
    const saveA = store.saveTreeCollapse(['General'])
    const saveB = store.saveTreeCollapse(['General', 'Deployment'])
    // A holds the tail: B is composed but not dialed yet.
    await Promise.resolve()
    await Promise.resolve()
    expect(dialCount).toBe(1)
    releaseA()
    await saveA
    const outcomeB = await saveB
    expect(outcomeB).toStrictEqual({ ok: true })
    expect(dialCount).toBe(2)
    // B's payload is the newest composed set (every save carries the
    // full current set, never a delta against an in-flight sibling).
    const bChanges = vi.mocked(ipc.commands.settingsSet).mock.calls[1]?.[0] ?? []
    expect(bChanges).toStrictEqual([{ key: 'ui.tree_collapse', value: '["General","Deployment"]' }])
    expect(store.values?.ui.treeCollapse).toEqual(['General', 'Deployment'])
  })

  it('a failed save in the tail does not poison the follower', async () => {
    const store = useSettingsStore()
    await store.load()
    const realSet = mockCommands.settingsSet
    let dialCount = 0
    vi.spyOn(ipc.commands, 'settingsSet').mockImplementation((changes) => {
      dialCount += 1
      if (dialCount === 1) {
        return Promise.reject(mockAppError('E_DB_LOCKED', 'error.db.locked', {}))
      }
      return realSet(changes)
    })
    const outcomeA = await store.saveTreeCollapse(['General'])
    expect(outcomeA.ok).toBe(false)
    const outcomeB = await store.saveTreeCollapse(['General', 'Deployment'])
    expect(outcomeB).toStrictEqual({ ok: true })
    expect(store.values?.ui.treeCollapse).toEqual(['General', 'Deployment'])
  })

  it('a queued collapse save never reverts a sibling the window saved while the queue held', async () => {
    // The round-1 review's P1: composition at CALL time would hand
    // save() a snapshot older than the map it diffs against — a queued
    // collapse save would re-send the old sibling value and revert the
    // window's change. The composer composes at DIAL time, so the
    // window's sibling value must survive BOTH queued saves verbatim.
    const store = useSettingsStore()
    await store.load()
    let releaseFirst!: () => void
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    const realSet = mockCommands.settingsSet
    let collapseDials = 0
    vi.spyOn(ipc.commands, 'settingsSet').mockImplementation((changes) => {
      // Only the FIRST COLLAPSE dial is held (gating by payload: the
      // window's save starts synchronously, before the tail's first
      // microtask — a call-count gate would hold the wrong dial).
      if (changes.some((change) => change.key === 'ui.tree_collapse')) {
        collapseDials += 1
        if (collapseDials === 1) {
          return gate.then(() => realSet(changes)) as Promise<SettingItem[]>
        }
      }
      return realSet(changes)
    })
    // Two rapid toggles: #1 holds the tail, #2 queues behind it.
    const first = store.saveTreeCollapse(['General'])
    const second = store.saveTreeCollapse(['General', 'Deployment'])
    // The Settings window saves a sibling while the tail is held (the
    // window's save is not chained on the collapse tail — its own
    // serialized ask is).
    const windowOutcome = await store.save(
      nextSettings(store.values as Settings, { backup: { retention: 55 } }),
    )
    expect(windowOutcome).toStrictEqual({ ok: true })
    expect(collapseDials).toBe(1)
    releaseFirst()
    await first
    const secondOutcome = await second
    expect(secondOutcome).toStrictEqual({ ok: true })
    // The collapse saves landed…
    expect(store.values?.ui.treeCollapse).toEqual(['General', 'Deployment'])
    // …and the window's sibling value is NOT reverted — neither in the
    // store's map nor on the wire itself (the bug shape re-sent
    // retention "10" and the mock row would show it).
    expect(store.values?.backup.retention).toBe(55)
    const row = mockState().settings.find((item) => item.key === 'backup.retention')
    expect(row?.value).toBe('55')
  })
})
