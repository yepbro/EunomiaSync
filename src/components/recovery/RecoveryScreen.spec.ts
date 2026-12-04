// The recovery screen's pins (T-219, the AC's oracle: component tests
// over the REAL mock IPC): the served `db_backups_list` copies render
// newest-first with their wire facts; choosing a copy and confirming
// sends `db_restore_backup` with exactly that copy's name; "Start with
// empty database" sends `db_recreate`; "Open data folder" sends
// `app_open_data_folder` with NO confirmation (§10 confirms only the
// recovery pair); the confirmations gate both destructive sends
// (declining sends nothing, one send in flight rests the buttons);
// the empty-copies world; the failed restore's §7.10 envelope — the
// REAL stale-screen refusal (a served copy removed from the mock
// state between render and send, the E_VALIDATION envelope naming
// `name`) answering §10's own recovery remedy in the action row (the
// T-438/D-395 recovery-surface override), the screen staying, a fresh
// ask clearing the stale envelope; the failed-list envelope (its
// doable §10 action kept — the override does not blanket the screen);
// a non-envelope rejection marking nothing. The oracles are the
// spec's literals (§10's button names), the wire values themselves
// and the envelope's contract — not the component's internals.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
import RecoveryScreen from './RecoveryScreen.vue'
import { i18n } from '../../i18n'
import { ipc, type DbBackupInfo } from '../../ipc'
import { formatDateTime } from '../../date'
import { resetMockState, setMockDbBackups } from '../../ipc/mock/state'
import type { FixtureProfile } from '../../ipc/fixtures/generator'

/** A small pinned world (the screen reads only the db-backups list). */
const PROFILE: FixtureProfile = {
  seed: 219,
  projects: 2,
  instructions: 1,
  headings: 0,
  assignments: 0,
  archivedProjects: 0,
  variantsPerInstruction: 1,
  exclusions: 0,
}

const DATA_DIR = '/home/dev/.local/share/eunomiasync'

const mounted: VueWrapper[] = []

/** Mounts the screen attached (the confirmation windows are native
 * <dialog> elements — their form submission needs a connected tree,
 * the BaseModal.spec posture). */
const mountScreen = (dataDir: string = DATA_DIR): VueWrapper => {
  const wrapper = mount(RecoveryScreen, {
    props: { dataDir },
    global: { plugins: [i18n] },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return wrapper
}

/** Drains the macrotask queue until the predicate holds (the house
 * settle idiom): a settled answer IS the flow's state. */
async function settleUntil(predicate: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 2000
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting: ${what}`)
    await flushPromises()
  }
}

/** The served fixture list, straight from the wire (before any mount). */
const servedCopies = async (): Promise<DbBackupInfo[]> => ipc.commands.dbBackupsList()

const copyRows = (wrapper: VueWrapper) => wrapper.findAll('.recovery-copy')

const findButton = (wrapper: VueWrapper, label: string) =>
  wrapper.findAll('button').find((button) => button.text() === label)

/** The rendered text of the alert's labeled fact row (a dt/dd pair),
 * scoped to the rendered AppErrorAlert (the UI-011 row oracle), read
 * through the row's parity pairs (D-492): the dt matches by its
 * visually-hidden name span, the value reads from the dd's own. */
function alertRow(scope: VueWrapper | DOMWrapper<Element>, label: string): string {
  const dts = scope.findAll('dt')
  const index = dts.findIndex((dt) => {
    const span = dt.get('.visually-hidden')
    // The name span must stay visible to AT (review r1 P2-2): a
    // doubly-hidden span would silence the row while reads still pass.
    expect(span.attributes('aria-hidden')).toBeUndefined()
    return span.text() === label
  })
  if (index === -1) throw new Error(`no row labeled "${label}"`)
  const dd = scope.findAll('dd')[index]
  if (dd === undefined) return ''
  // The dd's own span under the same guard (review r2): the value must
  // stay visible to AT exactly like its label.
  const span = dd.get('.visually-hidden')
  expect(span.attributes('aria-hidden')).toBeUndefined()
  return span.text()
}

/** The open confirmation dialog, when one is open. */
const openDialog = (wrapper: VueWrapper) => wrapper.find('dialog[open]')

/**
 * The spec's own size restatement (the independent oracle): the bytes
 * fact the screen must show for a wire `size_bytes` — binary units,
 * one decimal past the byte row. A local re-statement, not the
 * component's function: the pin holds against the wire input.
 */
function expectedSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

beforeEach(() => {
  resetMockState(PROFILE)
})

afterEach(() => {
  for (const wrapper of mounted) wrapper.unmount()
  mounted.length = 0
})

describe('RecoveryScreen (the §10 recovery mode, T-219)', () => {
  it('renders the data directory path it is handed', async () => {
    const wrapper = mountScreen()
    expect(wrapper.find('.recovery-path code').text()).toBe(DATA_DIR)
  })

  it('renders the honest unavailable line when the path never arrived', async () => {
    const wrapper = mountScreen('')
    expect(wrapper.find('.recovery-path').text()).toBe('The data folder path is unavailable.')
  })

  it('renders the served copies newest-first with their wire facts', async () => {
    const served = await servedCopies()
    expect(served.length).toBeGreaterThan(0)
    const wrapper = mountScreen()
    await settleUntil(() => copyRows(wrapper).length === served.length, 'the list renders')
    const names = copyRows(wrapper).map((row) => row.find('.recovery-copy-name').text())
    // The AC's oracle: the list IS the served answer, in the served
    // order (newest first — both backends sort).
    expect(names).toEqual(served.map((copy) => copy.name))
    // Each row carries THAT copy's facts: the size (the spec's own
    // restatement above) and the modification stamp rendered from the
    // wire value (the shared formatter's output, its own spec).
    for (const [index, row] of copyRows(wrapper).entries()) {
      const copy = served[index] as DbBackupInfo
      const facts = row.find('.recovery-copy-facts').text()
      expect(facts).toContain(expectedSize(copy.size_bytes))
      expect(facts).toContain(formatDateTime(copy.modified_utc))
    }
  })

  it('opens the data folder through app_open_data_folder — never a confirmation', async () => {
    const real = ipc.commands.appOpenDataFolder
    let calls = 0
    ipc.commands.appOpenDataFolder = vi.fn(async () => {
      calls += 1
      return null
    })
    try {
      const wrapper = mountScreen()
      const button = findButton(wrapper, 'Open data folder')
      expect(button).toBeDefined()
      await button?.trigger('click')
      await flushPromises()
      expect(calls).toBe(1)
      // §10 confirms only the recovery pair — no dialog ever opened.
      expect(openDialog(wrapper).exists()).toBe(false)
    } finally {
      ipc.commands.appOpenDataFolder = real
    }
  })

  it('gates the restore behind its confirmation, sends the chosen copy on confirm', async () => {
    const served = await servedCopies()
    const chosen = served[1] as DbBackupInfo
    const real = ipc.commands.dbRestoreBackup
    const sent: string[] = []
    ipc.commands.dbRestoreBackup = vi.fn(async (name: string) => {
      sent.push(name)
      return null
    })
    try {
      const wrapper = mountScreen()
      await settleUntil(() => copyRows(wrapper).length === served.length, 'the list renders')
      await copyRows(wrapper)[1]?.find('input').setValue(true)
      const restore = findButton(wrapper, 'Restore the selected copy')

      // The confirmation opens; nothing is sent yet.
      await restore?.trigger('click')
      const dialog = openDialog(wrapper)
      expect(dialog.exists()).toBe(true)
      expect(dialog.find('h2').text()).toBe('Restore this copy?')
      expect(dialog.text()).toContain(chosen.name)
      expect(sent).toEqual([])

      // Declining sends nothing and keeps the selection (retry).
      await dialog.find('button[value="cancel"]').trigger('click')
      await flushPromises()
      expect(openDialog(wrapper).exists()).toBe(false)
      expect(sent).toEqual([])
      const checked = wrapper.find('input[name="recovery-copy"]:checked')
      expect((checked.element as HTMLInputElement).value).toBe(chosen.name)

      // Confirming sends EXACTLY the chosen copy's name (the AC's
      // oracle) and answers the shell exactly once.
      await restore?.trigger('click')
      await openDialog(wrapper).find('button[value="confirm"]').trigger('click')
      await flushPromises()
      expect(sent).toEqual([chosen.name])
      expect(wrapper.emitted('recovered')).toHaveLength(1)
      expect(openDialog(wrapper).exists()).toBe(false)
    } finally {
      ipc.commands.dbRestoreBackup = real
    }
  })

  it('gates the recreate behind its confirmation, sends db_recreate on confirm', async () => {
    const real = ipc.commands.dbRecreate
    let calls = 0
    ipc.commands.dbRecreate = vi.fn(async () => {
      calls += 1
      return null
    })
    try {
      const wrapper = mountScreen()
      const recreate = findButton(wrapper, 'Start with empty database')
      await recreate?.trigger('click')
      const dialog = openDialog(wrapper)
      expect(dialog.exists()).toBe(true)
      expect(dialog.find('h2').text()).toBe('Start with an empty database?')
      expect(calls).toBe(0)
      await dialog.find('button[value="cancel"]').trigger('click')
      await flushPromises()
      expect(calls).toBe(0)
      await recreate?.trigger('click')
      await openDialog(wrapper).find('button[value="confirm"]').trigger('click')
      await flushPromises()
      expect(calls).toBe(1)
      expect(wrapper.emitted('recovered')).toHaveLength(1)
    } finally {
      ipc.commands.dbRecreate = real
    }
  })

  it('rests both destructive buttons while one send is in flight', async () => {
    const real = ipc.commands.dbRecreate
    // The executor's assignment is invisible to control-flow analysis —
    // a no-op default keeps the type honest.
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    ipc.commands.dbRecreate = vi.fn(async () => {
      await gate
      return null
    })
    try {
      const wrapper = mountScreen()
      await settleUntil(
        () => findButton(wrapper, 'Start with empty database') !== undefined,
        'the actions render',
      )
      await findButton(wrapper, 'Start with empty database')?.trigger('click')
      await openDialog(wrapper).find('button[value="confirm"]').trigger('click')
      // The send is in flight: the recreate rests ANNOUNCED (T-507/
      // D-447 — `disabled` stays false, the focusability fact;
      // `aria-disabled` announces, the dim class renders). The
      // restore's empty-handed member (nothing is selected in this
      // world) announces with it (T-525/D-468 — the native disable
      // left the button entirely; the focusability fact holds).
      const recreate = findButton(wrapper, 'Start with empty database')
      const restore = findButton(wrapper, 'Restore the selected copy')
      expect((recreate?.element as HTMLButtonElement).disabled).toBe(false)
      expect((restore?.element as HTMLButtonElement).disabled).toBe(false)
      expect(recreate?.attributes('aria-disabled')).toBe('true')
      expect(restore?.attributes('aria-disabled')).toBe('true')
      expect(recreate?.classes('btn-resting')).toBe(true)
      expect(restore?.classes('btn-resting')).toBe(true)
      expect(wrapper.find('input[name="recovery-copy"]').attributes('disabled')).toBeDefined()
      release()
      await settleUntil(() => (wrapper.emitted('recovered')?.length ?? 0) === 1, 'the settle')
    } finally {
      ipc.commands.dbRecreate = real
    }
  })

  it('renders the honest empty state over an empty db-backups folder', async () => {
    setMockDbBackups([])
    const wrapper = mountScreen()
    await settleUntil(
      () => wrapper.find('.recovery-copies .recovery-empty').exists(),
      'the empty state renders',
    )
    expect(wrapper.find('.recovery-copies .recovery-empty').text()).toContain('No copies')
    expect(copyRows(wrapper).length).toBe(0)
    // Nothing to select: the restore rests ANNOUNCED (T-525/D-468 —
    // the empty hand states why, focusability kept). The other two
    // stay live.
    const emptyRestore = findButton(wrapper, 'Restore the selected copy')
    expect((emptyRestore?.element as HTMLButtonElement).disabled).toBe(false)
    expect(emptyRestore?.attributes('aria-disabled')).toBe('true')
    expect(emptyRestore?.classes('btn-resting')).toBe(true)
    expect(findButton(wrapper, 'Start with empty database')?.attributes('disabled')).toBeUndefined()
    expect(findButton(wrapper, 'Open data folder')?.attributes('disabled')).toBeUndefined()
  })

  it('renders the failed restore as the §7.10 envelope — the stale-screen refusal', async () => {
    const served = await servedCopies()
    const chosen = served[0] as DbBackupInfo
    const wrapper = mountScreen()
    await settleUntil(() => copyRows(wrapper).length === served.length, 'the list renders')
    await copyRows(wrapper)[0]?.find('input').setValue(true)
    // The copy vanishes after it was rendered — the real folder's own
    // race (a hand-pruned copy); the REAL mock arm now refuses the
    // send with its typed envelope. No spy: the refusal is the wire's.
    setMockDbBackups(served.slice(1))
    await findButton(wrapper, 'Restore the selected copy')?.trigger('click')
    await openDialog(wrapper).find('button[value="confirm"]').trigger('click')
    await flushPromises()

    // The screen stays; the refusal lands in the screen's own region,
    // with the refused copy's name as the screen-local "where" line
    // (the round-1 P2-3 fix — the shared alert's where-row knows only
    // path/project params).
    expect(wrapper.emitted('recovered')).toBeUndefined()
    const region = wrapper.find('.recovery-region .app-error')
    expect(region.exists()).toBe(true)
    expect(region.find('.title .visually-hidden').text()).toContain(
      'A field or value failed validation',
    )
    expect(region.text()).toContain('E_VALIDATION')
    // The recovery-surface override (T-438/D-395): the same envelope
    // on a form surface says "Fix the invalid field…" — here the alert
    // answers §10's own E_DB_CORRUPT remedy, pinned verbatim from the
    // catalog (the text §10's row carries, T-143's transcription).
    expect(alertRow(region, 'What to do')).toBe(
      'Pick a database copy on the recovery screen, or start with an empty database.',
    )
    expect(wrapper.find('.recovery-refused').text()).toContain(chosen.name)
    // The refused name rides the copyable envelope (params echo).
    expect(region.find('pre').text()).toContain(chosen.name)
    // The refused send re-read the list (the round-1 P3-3 fix): the
    // vanished copy left the radios and the selection cleared with it
    // — the restore rests until the user re-picks.
    await settleUntil(() => copyRows(wrapper).length === served.length - 1, 'the list re-reads')
    expect(copyRows(wrapper).map((row) => row.find('.recovery-copy-name').text())).not.toContain(
      chosen.name,
    )
    expect(wrapper.find('input[name="recovery-copy"]:checked').exists()).toBe(false)
    // The cleared selection rests ANNOUNCED (T-525/D-468): the
    // restore states why it will not act, focusability kept — this
    // settle is the live flip's own world (the dedicated pin below
    // holds the focus through it).
    const refusedRestore = findButton(wrapper, 'Restore the selected copy')
    expect((refusedRestore?.element as HTMLButtonElement).disabled).toBe(false)
    expect(refusedRestore?.attributes('aria-disabled')).toBe('true')
    expect(refusedRestore?.classes('btn-resting')).toBe(true)

    // The stale envelope does not survive a fresh ask: the user
    // re-picks a served copy (the cleared selection), the ask clears
    // the region and opens the dialog; the world heals under it, the
    // retry confirms and the recovery answers.
    await copyRows(wrapper)[0]?.find('input').setValue(true)
    await findButton(wrapper, 'Restore the selected copy')?.trigger('click')
    expect(wrapper.find('.recovery-region .app-error').exists()).toBe(false)
    setMockDbBackups([...served])
    await openDialog(wrapper).find('button[value="confirm"]').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('recovered')).toHaveLength(1)
    expect(wrapper.find('.recovery-region .app-error').exists()).toBe(false)
  })

  it('renders an opener refusal in the action region (the real OpenerError envelope)', async () => {
    // The real wire form (commands.rs:389-397): the opener failure is
    // the D-037 fallback — E_DB_LOCKED with the `OpenerError` detail —
    // NOT an invented code. The region renders it; the diagnostic tag
    // also keeps it distinct from the recovery verdict (the facade's
    // predicate keys on `NoDatabase`, so this envelope never flips the
    // shell).
    const real = ipc.commands.appOpenDataFolder
    let calls = 0
    ipc.commands.appOpenDataFolder = vi.fn(async () => {
      calls += 1
      if (calls === 1)
        throw {
          code: 'E_DB_LOCKED',
          message_key: 'errors.db_locked',
          params: {},
          details: { os_kind: 'OpenerError', os_message: 'no file manager' },
        }
      if (calls === 2) throw new Error('wiring bug')
      return null
    })
    try {
      const wrapper = mountScreen()
      await settleUntil(
        () => findButton(wrapper, 'Open data folder')?.attributes('disabled') === undefined,
        'the actions render',
      )
      // The refusal renders the wire the user actually sees.
      await findButton(wrapper, 'Open data folder')?.trigger('click')
      await flushPromises()
      let region = wrapper.find('.recovery-region .app-error')
      expect(region.exists()).toBe(true)
      expect(region.text()).toContain('E_DB_LOCKED')
      expect(region.text()).toContain('OpenerError')
      // An off-contract rejection may not ERASE the rendered refusal
      // (the round-2 P3-1 fix — the quiet posture marks nothing, it
      // does not clear): the valid envelope survives the click.
      await findButton(wrapper, 'Open data folder')?.trigger('click')
      await flushPromises()
      region = wrapper.find('.recovery-region .app-error')
      expect(region.exists()).toBe(true)
      expect(region.text()).toContain('E_DB_LOCKED')
      expect(region.text()).toContain('OpenerError')
    } finally {
      ipc.commands.appOpenDataFolder = real
    }
  })

  it('holds the latch through the post-refusal list re-read (round-2 P3-2)', async () => {
    const served = await servedCopies()
    const realList = ipc.commands.dbBackupsList
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let gated = false
    ipc.commands.dbBackupsList = vi.fn(async () => {
      if (gated) {
        await gate
        return served.slice(1)
      }
      return realList()
    })
    try {
      const wrapper = mountScreen()
      await settleUntil(() => copyRows(wrapper).length === served.length, 'the list renders')
      await copyRows(wrapper)[0]?.find('input').setValue(true)
      // The copy vanishes; the send refuses and the refusal's re-read
      // hits the gated stub.
      setMockDbBackups(served.slice(1))
      gated = true
      await findButton(wrapper, 'Restore the selected copy')?.trigger('click')
      await openDialog(wrapper).find('button[value="confirm"]').trigger('click')
      await flushPromises()
      // The re-read window: the latch holds — the destructive pair
      // rests ANNOUNCED through it (T-507/D-447; the restore keeps
      // focusability here: its selection stands) and cannot re-arm
      // against the doomed selection (the guards).
      expect(
        findButton(wrapper, 'Restore the selected copy')?.attributes('disabled'),
      ).toBeUndefined()
      expect(findButton(wrapper, 'Restore the selected copy')?.attributes('aria-disabled')).toBe(
        'true',
      )
      expect(
        findButton(wrapper, 'Start with empty database')?.attributes('disabled'),
      ).toBeUndefined()
      expect(findButton(wrapper, 'Start with empty database')?.attributes('aria-disabled')).toBe(
        'true',
      )
      // The guards are the block the announcement cannot carry: forced
      // activations on the resting pair land nothing — no second
      // confirmation can open over the held send.
      findButton(wrapper, 'Restore the selected copy')?.trigger('click')
      findButton(wrapper, 'Start with empty database')?.trigger('click')
      await flushPromises()
      expect(openDialog(wrapper).exists()).toBe(false)
      release()
      await settleUntil(() => copyRows(wrapper).length === served.length - 1, 'the re-read settles')
      // The settle pin: the latch dropped — the rest LIFTED (the
      // announcement and the dim class gone, the property still false
      // on the recreate; the restore's fresh empty selection rests
      // ANNOUNCED — T-525/D-468, focusability kept).
      const recreateSettled = findButton(wrapper, 'Start with empty database')
      expect(recreateSettled?.attributes('aria-disabled')).toBeUndefined()
      expect(recreateSettled?.classes('btn-resting')).toBe(false)
      expect((recreateSettled?.element as HTMLButtonElement).disabled).toBe(false)
      const restoreSettled = findButton(wrapper, 'Restore the selected copy')
      expect((restoreSettled?.element as HTMLButtonElement).disabled).toBe(false)
      expect(restoreSettled?.attributes('aria-disabled')).toBe('true')
      expect(restoreSettled?.classes('btn-resting')).toBe(true)
      // The latch dropped: the vanished copy's selection cleared and a
      // fresh pick arms the restore again — the announcement and the
      // dim LIFT with it.
      expect(wrapper.find('input[name="recovery-copy"]:checked').exists()).toBe(false)
      await copyRows(wrapper)[0]?.find('input').setValue(true)
      const restoreRearmed = findButton(wrapper, 'Restore the selected copy')
      expect((restoreRearmed?.element as HTMLButtonElement).disabled).toBe(false)
      expect(restoreRearmed?.attributes('aria-disabled')).toBeUndefined()
      expect(restoreRearmed?.classes('btn-resting')).toBe(false)
    } finally {
      ipc.commands.dbBackupsList = realList
    }
  })

  it('keeps the focused restore alive when the re-read clears the selection under it (T-525/D-468)', async () => {
    const served = await servedCopies()
    const realList = ipc.commands.dbBackupsList
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let gated = false
    ipc.commands.dbBackupsList = vi.fn(async () => {
      if (gated) {
        await gate
        return served.slice(1)
      }
      return realList()
    })
    try {
      const wrapper = mountScreen()
      await settleUntil(() => copyRows(wrapper).length === served.length, 'the list renders')
      await copyRows(wrapper)[0]?.find('input').setValue(true)
      // The live-transition posture (D-447's round-1 P2-6): the
      // dialog's close returns the position to the opener
      // (BaseModal.vue:217-221) and the refused send's re-read runs
      // under that returned focus. Hold the Restore button's focus
      // through the whole flow — the state the empty-selection flip
      // lands in.
      const restore = findButton(wrapper, 'Restore the selected copy')
      const restoreEl = restore?.element as HTMLButtonElement
      restoreEl.focus()
      expect(document.activeElement).toBe(restoreEl)

      // The copy vanishes; the send refuses and the refusal's re-read
      // hits the gated stub. The selection clear is APP-DRIVEN — no
      // gesture moves the focus first.
      setMockDbBackups(served.slice(1))
      gated = true
      await restore?.trigger('click')
      await flushPromises()
      await openDialog(wrapper).find('button[value="confirm"]').trigger('click')
      release()
      await settleUntil(() => copyRows(wrapper).length === served.length - 1, 'the re-read settles')

      // The focusability fact: the button survived the app-driven flip
      // as a live control. HTML bars a disabled control from focus and
      // the browser would drop the position to body; the property pin
      // is the mutant-killer (the honest platform note rides from
      // T-433: happy-dom holds a focused element through a disable, so
      // the activeElement half documents the intent, not a kill).
      const settled = findButton(wrapper, 'Restore the selected copy')
      expect((settled?.element as HTMLButtonElement).disabled).toBe(false)
      // The announcement: the cleared selection states why the button
      // will not act, with the rest dim.
      expect(settled?.attributes('aria-disabled')).toBe('true')
      expect(settled?.classes('btn-resting')).toBe(true)
      expect(document.activeElement).toBe(restoreEl)

      // The guard is the block: a forced activation on the announced
      // empty hand lands nothing.
      await settled?.trigger('click')
      await flushPromises()
      expect(openDialog(wrapper).exists()).toBe(false)

      // The lift: a fresh pick re-arms — the announcement and the dim
      // go, the ask opens again.
      await copyRows(wrapper)[0]?.find('input').setValue(true)
      const armed = findButton(wrapper, 'Restore the selected copy')
      expect((armed?.element as HTMLButtonElement).disabled).toBe(false)
      expect(armed?.attributes('aria-disabled')).toBeUndefined()
      expect(armed?.classes('btn-resting')).toBe(false)
      await armed?.trigger('click')
      expect(openDialog(wrapper).exists()).toBe(true)
    } finally {
      ipc.commands.dbBackupsList = realList
    }
  })

  it('renders the size arms the fixtures never reach, over staged copies', async () => {
    // The round-1 nit's coverage gap: the fixture sizes stay above one
    // KiB, so the byte branch and the u32-saturation display fact were
    // unpinned. The DTO is the wire — stage the arms honestly.
    setMockDbBackups([
      { name: 'tiny.sqlite3', size_bytes: 512, modified_utc: '2026-11-28T10:00:00Z' },
      { name: 'mid.sqlite3', size_bytes: 1_572_864, modified_utc: '2026-11-28T11:00:00Z' },
      {
        name: 'saturated.sqlite3',
        size_bytes: 4_294_967_295,
        modified_utc: '2026-11-28T12:00:00Z',
      },
    ])
    const wrapper = mountScreen()
    await settleUntil(() => copyRows(wrapper).length === 3, 'the staged list renders')
    // The serve order is the mtime sort — match the facts by name.
    const factsByName = new Map(
      copyRows(wrapper).map((row) => [
        row.find('.recovery-copy-name').text(),
        row.find('.recovery-copy-facts').text(),
      ]),
    )
    expect(factsByName.get('tiny.sqlite3')).toContain('512 B')
    expect(factsByName.get('mid.sqlite3')).toContain('1.5 MiB')
    // The saturated u32::MAX reports the honest display fact the DTO
    // documents (bindings.ts:2406-2411).
    expect(factsByName.get('saturated.sqlite3')).toContain('4096.0 MiB')
  })

  it('marks nothing when the send rejects off-contract (the quiet posture)', async () => {
    const served = await servedCopies()
    const real = ipc.commands.dbRestoreBackup
    ipc.commands.dbRestoreBackup = vi.fn(async () => {
      throw new Error('wiring bug')
    })
    try {
      const wrapper = mountScreen()
      await settleUntil(() => copyRows(wrapper).length === served.length, 'the list renders')
      await copyRows(wrapper)[0]?.find('input').setValue(true)
      await findButton(wrapper, 'Restore the selected copy')?.trigger('click')
      await openDialog(wrapper).find('button[value="confirm"]').trigger('click')
      await flushPromises()
      // The contract did not hold: no envelope is fabricated, the
      // screen stays usable (the selection and the buttons live).
      expect(wrapper.find('.recovery-region .app-error').exists()).toBe(false)
      expect(wrapper.emitted('recovered')).toBeUndefined()
      expect(
        findButton(wrapper, 'Restore the selected copy')?.attributes('disabled'),
      ).toBeUndefined()
      expect(copyRows(wrapper)[0]?.find('input').element.checked).toBe(true)
    } finally {
      ipc.commands.dbRestoreBackup = real
    }
  })

  it('renders a failed list read as its §7.10 envelope, no rows', async () => {
    const real = ipc.commands.dbBackupsList
    ipc.commands.dbBackupsList = vi.fn(async () => {
      throw {
        code: 'E_DISK_FULL',
        message_key: 'errors.disk_full',
        params: {},
        details: null,
      }
    })
    try {
      const wrapper = mountScreen()
      await settleUntil(
        () => wrapper.find('.recovery-copies .app-error').exists(),
        'the envelope renders',
      )
      const region = wrapper.find('.recovery-copies .app-error')
      expect(region.find('.title .visually-hidden').text()).toContain(
        'There is no space left on the volume',
      )
      expect(region.text()).toContain('E_DISK_FULL')
      // The recovery override does not blanket the screen (T-438/D-395):
      // under the same recoveryMode prop a doable §10 action keeps its
      // own row — only the form-presuming codes are replaced.
      expect(alertRow(region, 'What to do')).toBe('Free up space on the volume, then try again.')
      expect(copyRows(wrapper).length).toBe(0)
      // No healthy list, no restore — the empty hand rests ANNOUNCED
      // (T-525/D-468, focusability kept); the other actions stay.
      const listlessRestore = findButton(wrapper, 'Restore the selected copy')
      expect((listlessRestore?.element as HTMLButtonElement).disabled).toBe(false)
      expect(listlessRestore?.attributes('aria-disabled')).toBe('true')
      expect(listlessRestore?.classes('btn-resting')).toBe(true)
    } finally {
      ipc.commands.dbBackupsList = real
    }
  })

  it('marks nothing for a non-envelope rejection (the quiet posture)', async () => {
    const real = ipc.commands.dbBackupsList
    ipc.commands.dbBackupsList = vi.fn(async () => {
      throw new Error('wiring bug')
    })
    try {
      const wrapper = mountScreen()
      await settleUntil(
        () => wrapper.find('.recovery-copies [role="alert"]').exists(),
        'the fallback line renders',
      )
      // The contract did not hold: no envelope is fabricated — the
      // honest failed-read line renders instead.
      expect(wrapper.find('.recovery-copies .app-error').exists()).toBe(false)
      expect(wrapper.find('.recovery-copies [role="alert"]').text()).toBe(
        'Reading the copies failed.',
      )
      expect(copyRows(wrapper).length).toBe(0)
    } finally {
      ipc.commands.dbBackupsList = real
    }
  })
})
