import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import AppErrorAlert from './AppErrorAlert.vue'
import {
  ERROR_ACTION_GROUPS,
  ERROR_ACTION_OVERRIDES,
  ERROR_NO_CHANGES,
  ERROR_RECOVERY_ACTION_OVERRIDES,
  errorActionKey,
  errorNoChangesKey,
} from './app-error-actions'
import { i18n } from '../i18n'
import type { AppErrorWire, ErrorCode } from '../ipc'

// The UI-011 criterion, behaviorally: an error carrying `params` and
// `details` renders all four blocks (what/where/why/what-to-do) plus
// the collapsed copyable envelope; unknown message keys fall back
// honestly; the OS facts stay visible (BKP-005) while the raw OS
// message stays in the envelope — the one T-204/D-363 exception being
// the backup failure's composed BKP-005 line, which renders as the
// visible Cause row beside the no-write reassurance. Every assertion
// derives from the spec/copy text, never from the component's
// internals.

/** A §7.10 envelope with every block exercised (params + OS details). */
const writeFailed: AppErrorWire = {
  code: 'E_WRITE_FAILED',
  message_key: 'errors.write_failed',
  params: { project: 'web', path: '/srv/web/AGENTS.md' },
  details: {
    os_code: 13,
    os_kind: 'PermissionDenied',
    os_message: 'Permission denied (os error 13)',
  },
}

/** The exact JSON the Copy button must put on the clipboard. */
const WRITE_FAILED_ENVELOPE = JSON.stringify(
  {
    code: 'E_WRITE_FAILED',
    message_key: 'errors.write_failed',
    params: { project: 'web', path: '/srv/web/AGENTS.md' },
    details: {
      os_code: 13,
      os_kind: 'PermissionDenied',
      os_message: 'Permission denied (os error 13)',
    },
  },
  null,
  2,
)

function mountAlert(error: AppErrorWire, contextKey?: string, recoveryMode?: boolean): VueWrapper {
  const props: { error: AppErrorWire; contextKey?: string; recoveryMode?: boolean } = { error }
  if (contextKey !== undefined) props.contextKey = contextKey
  if (recoveryMode === true) props.recoveryMode = true
  return mount(AppErrorAlert, {
    props,
    global: { plugins: [i18n] },
  })
}

/**
 * The rendered text of the labeled row `<dt>Label</dt><dd>value</dd>`,
 * read through the parity pairs (D-492): the dt matches by its
 * visually-hidden name span, the value reads from the dd's own.
 */
function rowValue(wrapper: VueWrapper, label: string): string {
  const dts = wrapper.findAll('dt')
  const index = dts.findIndex((dt) => atText(dt) === label)
  if (index === -1) throw new Error(`no row labeled "${label}"`)
  return atText(wrapper.findAll('dd')[index])
}

/**
 * The block's AT-read string — its visually-hidden name span's content
 * (the D-492 parity pair: the bridge names the block from this span).
 * The span must stay visible to AT: a doubly-hidden span (aria-hidden
 * on it too) would silence the block entirely while every text read
 * still passes — guarded here so every atText-based pin covers it
 * (review r1 P2-2).
 */
function atText(block: DOMWrapper<Element>): string {
  const span = block.get('.visually-hidden')
  expect(span.attributes('aria-hidden')).toBeUndefined()
  return span.text()
}

/**
 * The block's visible presentation — its aria-hidden spans' texts
 * joined (the title's presentational icon rides its own aria-hidden
 * span beside the twin).
 */
function seenText(block: DOMWrapper<Element>): string {
  return block
    .findAll('span[aria-hidden="true"]')
    .map((span) => span.text())
    .join(' ')
    .trim()
}

describe('AppErrorAlert', () => {
  describe('UI-011 blocks for an error with params and details', () => {
    let wrapper: VueWrapper
    beforeEach(() => {
      wrapper = mountAlert(writeFailed)
    })

    it('announces itself as an alert', () => {
      expect(wrapper.find('[role="alert"]').exists()).toBe(true)
    })

    it('keeps the disclosure and the copy feedback outside the alert region', () => {
      // The alert announces the error; the collapsed envelope, its
      // Copy button and the feedback live region are tools beside it
      // (nested live regions re-announce unpredictably).
      const alert = wrapper.find('[role="alert"]')
      expect(alert.find('details').exists()).toBe(false)
      expect(alert.find('.copy').exists()).toBe(false)
      expect(alert.find('[role="status"]').exists()).toBe(false)
    })

    it('renders the "what happened" title from the message key', () => {
      // The parity pair (D-492): the AT-read name span carries the
      // plain title (the icon is presentational, not part of the
      // name), the visible twin composes icon + text — exactly what a
      // sighted user reads.
      const titleBlock = wrapper.find('.title')
      expect(atText(titleBlock)).toBe('Writing the target file failed')
      expect(seenText(titleBlock)).toBe('⚠ Writing the target file failed')
    })

    it('renders the "where" row from the path and project params', () => {
      expect(rowValue(wrapper, 'Where')).toBe('web — /srv/web/AGENTS.md')
    })

    it('renders the "why" row with the code and the visible OS facts', () => {
      // BKP-005: the OS code and error type are visible, not collapsed.
      expect(rowValue(wrapper, 'Why')).toBe('E_WRITE_FAILED — OS error 13 (PermissionDenied)')
    })

    it('renders the "what to do" row with the §10 user action', () => {
      expect(rowValue(wrapper, 'What to do')).toBe(
        'Run the sync again; if the file stays damaged, restore it from the backup in the data directory.',
      )
    })

    it('each facts row is a parity pair naming its label and value (D-492)', () => {
      // The alert region announces through these rows; bare dt/dd text
      // exposes empty on the WebKitGTK bridge (D-485 fact 3). Both the
      // label and the value carry the visually-hidden name span; the
      // visible twins are aria-hidden carrying the same strings, so a
      // healthy engine reads each once. A mutant stripping a span (or
      // un-hiding a twin) goes red here.
      const rows = wrapper
        .findAll('dt')
        .map((dt, index) => ({ dt, dd: wrapper.findAll('dd')[index] }))
      const where = rows.find((row) => atText(row.dt) === 'Where')
      if (where === undefined) throw new Error('no "Where" row rendered')
      expect(atText(where.dd)).toBe('web — /srv/web/AGENTS.md')
      expect(seenText(where.dt)).toBe('Where')
      expect(seenText(where.dd)).toBe('web — /srv/web/AGENTS.md')
      const why = rows.find((row) => atText(row.dt) === 'Why')
      if (why === undefined) throw new Error('no "Why" row rendered')
      expect(atText(why.dd)).toBe('E_WRITE_FAILED — OS error 13 (PermissionDenied)')
      expect(seenText(why.dd)).toBe('E_WRITE_FAILED — OS error 13 (PermissionDenied)')
    })

    it('keeps the raw OS message out of the visible rows (envelope only)', () => {
      expect(wrapper.find('.facts').text()).not.toContain('Permission denied (os error 13)')
    })

    it('collapses the full envelope behind the details disclosure', () => {
      const details = wrapper.find('details')
      expect(details.exists()).toBe(true)
      expect((details.element as HTMLDetailsElement).open).toBe(false)
      expect(wrapper.find('summary').text()).toBe('Technical details')
    })

    it('renders code, message_key, params and details inside the envelope', () => {
      // The card's criterion: an error with params and details renders
      // them — the envelope carries the full §7.10 wire form.
      expect(wrapper.find('.envelope').text()).toBe(WRITE_FAILED_ENVELOPE)
    })
  })

  describe('title interpolation of params (producer-stable keys)', () => {
    it('interpolates the schema versions of a too-new database', () => {
      // The shape `DbInitError::app_error` pins (db.rs TooNew arm).
      const error: AppErrorWire = {
        code: 'E_DB_TOO_NEW',
        message_key: 'errors.db_too_new',
        params: {
          path: '/data/db/eunomiasync.sqlite3',
          database_schema_version: '2',
          app_schema_version: '1',
        },
        details: null,
      }
      const wrapper = mountAlert(error)
      expect(atText(wrapper.find('.title'))).toBe(
        'The database uses schema 2, but this app supports only 1',
      )
    })

    it('interpolates the quick_check evidence of a corrupt database', () => {
      const error: AppErrorWire = {
        code: 'E_DB_CORRUPT',
        message_key: 'errors.db_corrupt',
        params: { path: '/data/db/eunomiasync.sqlite3', detail: 'row 3 missing data' },
        details: null,
      }
      const wrapper = mountAlert(error)
      expect(atText(wrapper.find('.title'))).toBe('The database is damaged (row 3 missing data)')
    })
  })

  describe('the UPD-004 family key (rolled-back migration)', () => {
    // `errors.update_migration_failed` is the one non-default key the
    // Rust side already emits (db.rs Migration arm, params pinned by
    // the db suite): its title and its action override the §10 row.
    const migrationFailed: AppErrorWire = {
      code: 'E_UPDATE_FAILED',
      message_key: 'errors.update_migration_failed',
      params: {
        path: '/data/db/eunomiasync.sqlite3',
        backup_path: '/data/db-backups/pre-migration-v1-20261118T101500123Z.sqlite3',
      },
      details: null,
    }

    it('renders the UPD-004 title', () => {
      const wrapper = mountAlert(migrationFailed)
      expect(atText(wrapper.find('.title'))).toBe(
        'A database migration failed and was rolled back; the app did not change the database',
      )
    })

    it('overrides the §10 action with the install-previous-version advice', () => {
      const wrapper = mountAlert(migrationFailed)
      expect(rowValue(wrapper, 'What to do')).toBe(
        'Install the previous app version, or update to a fixed release. The pre-migration copy of the database is at /data/db-backups/pre-migration-v1-20261118T101500123Z.sqlite3.',
      )
    })
  })

  describe('the recovery-surface override (T-438, D-395)', () => {
    // The REAL refused-restore envelope (the recovery mock arm's typed
    // unknown-name refusal — the stale-screen world of
    // RecoveryScreen.spec.ts): the shared `errors.validation` family,
    // the exact envelope every form surface produces. The FLAG — not
    // the envelope — decides: the same wire renders §10's form advice
    // on any other surface and §10's own recovery remedy on the
    // recovery screen.
    const refusedRestore: AppErrorWire = {
      code: 'E_VALIDATION',
      message_key: 'errors.validation',
      params: { name: 'daily-20261130.sqlite3' },
      details: null,
    }

    it('answers the §10 recovery remedy for a form-presuming code on the recovery screen', () => {
      const wrapper = mountAlert(refusedRestore, undefined, true)
      expect(rowValue(wrapper, 'What to do')).toBe(
        'Pick a database copy on the recovery screen, or start with an empty database.',
      )
    })

    it('keeps the §10 form advice for the same envelope without the flag', () => {
      // The non-inflation pin: every other surface (the twelve
      // consumers, none passing recoveryMode) keeps the code's §10
      // group — a mutant keying the override on the envelope alone,
      // with no surface flag, reds here.
      const wrapper = mountAlert(refusedRestore)
      expect(rowValue(wrapper, 'What to do')).toBe('Fix the invalid field, then save again.')
    })

    it('keeps a doable §10 action under the flag (the override does not blanket the screen)', () => {
      // E_DISK_FULL's "free up space" stays doable on the recovery
      // screen: the same prop replaces only the form-presuming codes
      // (the D-395 partial table), never every code rendered there.
      const wrapper = mountAlert(
        { ...refusedRestore, code: 'E_DISK_FULL', message_key: 'errors.disk_full' },
        undefined,
        true,
      )
      expect(rowValue(wrapper, 'What to do')).toBe('Free up space on the volume, then try again.')
    })
  })

  describe('fallback for an unknown message key', () => {
    it('falls back to the generic title while the other blocks keep rendering', () => {
      // `errors.validation.name_too_long` is the documented
      // `E_VALIDATION` family shape (errors.rs's message-family
      // invariant) — the catalog does not carry family members yet, so
      // this is the honest drift case.
      const error: AppErrorWire = {
        ...writeFailed,
        code: 'E_VALIDATION',
        message_key: 'errors.validation.name_too_long',
      }
      const wrapper = mountAlert(error)
      expect(atText(wrapper.find('.title'))).toBe('Something went wrong')
      expect(rowValue(wrapper, 'Where')).toBe('web — /srv/web/AGENTS.md')
      expect(rowValue(wrapper, 'Why')).toBe('E_VALIDATION — OS error 13 (PermissionDenied)')
      // The family key rides its code's §10 action group.
      expect(rowValue(wrapper, 'What to do')).toBe('Fix the invalid field, then save again.')
      expect(wrapper.find('.envelope').text()).toContain(
        '"message_key": "errors.validation.name_too_long"',
      )
    })
  })

  describe('the "where" row tracks the params that exist', () => {
    it.each([
      ['path only', { path: '/srv/web' }, '/srv/web'],
      ['project only', { project: 'web' }, 'web'],
    ])('renders %s', (_name, params, expected) => {
      const wrapper = mountAlert({ ...writeFailed, params })
      expect(rowValue(wrapper, 'Where')).toBe(expected)
    })

    it('omits the row when params carry neither path nor project', () => {
      const wrapper = mountAlert({
        ...writeFailed,
        params: { field: 'name' },
      })
      expect(wrapper.findAll('dt').map((dt) => dt.text())).not.toContain('Where')
    })
  })

  describe('the "why" row tracks the OS facts that exist', () => {
    it('shows the code alone when there are no details', () => {
      const wrapper = mountAlert({ ...writeFailed, details: null })
      expect(rowValue(wrapper, 'Why')).toBe('E_WRITE_FAILED')
    })

    it('shows the OS code without a kind', () => {
      const wrapper = mountAlert({
        ...writeFailed,
        details: { os_code: 28, os_kind: null, os_message: null },
      })
      expect(rowValue(wrapper, 'Why')).toBe('E_WRITE_FAILED — OS error 28')
    })

    it('shows the kind when the OS code is absent (BKP-005 "or error type")', () => {
      const wrapper = mountAlert({
        ...writeFailed,
        details: { os_code: null, os_kind: 'DatabaseBusy', os_message: 'database is locked' },
      })
      expect(rowValue(wrapper, 'Why')).toBe('E_WRITE_FAILED — DatabaseBusy')
    })
  })

  describe('§10 action mapping (rendered behavior)', () => {
    const actionFor = (code: ErrorCode, messageKey: string): string =>
      rowValue(
        mountAlert({ ...writeFailed, code, message_key: messageKey, details: null }),
        'What to do',
      )

    it('shares one action between E_WRITE_FAILED and E_VERIFY_FAILED', () => {
      const write = actionFor('E_WRITE_FAILED', 'errors.write_failed')
      const verify = actionFor('E_VERIFY_FAILED', 'errors.verify_failed')
      expect(write).toBe(verify)
      expect(write).toBe(
        'Run the sync again; if the file stays damaged, restore it from the backup in the data directory.',
      )
    })

    it('shares one action between the three E_TARGET_* codes', () => {
      const actions = [
        actionFor('E_TARGET_IS_DIR', 'errors.target_is_dir'),
        actionFor('E_TARGET_BROKEN_LINK', 'errors.target_broken_link'),
        actionFor('E_TARGET_OUTSIDE_ROOT', 'errors.target_outside_root'),
      ]
      expect(new Set(actions).size).toBe(1)
      expect(actions[0]).toBe(
        'Fix the target path so it is a regular file inside the project root.',
      )
    })

    it('keeps "wait" for the running sync apart from plain "retry"', () => {
      // §10's remedies differ: E_SYNC_RUNNING presumes a running
      // operation; the busy-db and update failures do not.
      expect(actionFor('E_SYNC_RUNNING', 'errors.sync_running')).toBe(
        'Wait until the running operation finishes, then try again.',
      )
      expect(actionFor('E_DB_LOCKED', 'errors.db_locked')).toBe('Try again in a moment.')
      expect(actionFor('E_UPDATE_FAILED', 'errors.update_failed')).toBe('Try again in a moment.')
    })
  })

  describe('operation context', () => {
    it('renders the context line for a known key', () => {
      const wrapper = mountAlert(writeFailed, 'app.title')
      expect(atText(wrapper.find('.context'))).toBe('EunomiaSync')
      // The parity twin (review r1 P2-2): the visible twin read
      // selects on the aria-hidden attribute.
      expect(wrapper.get('.context span[aria-hidden="true"]').text()).toBe('EunomiaSync')
    })

    it('renders nothing for an unknown key', () => {
      const wrapper = mountAlert(writeFailed, 'errors.no.such.key')
      expect(wrapper.find('.context').exists()).toBe(false)
    })

    it('renders nothing without a context key', () => {
      expect(mountAlert(writeFailed).find('.context').exists()).toBe(false)
    })
  })

  describe('copying the envelope', () => {
    const writeText = vi.fn<(text: string) => Promise<void>>()
    let restoreExecCommand: (() => void) | undefined

    /** Installs a mock `document.execCommand`; afterEach restores it. */
    function mockExecCommand(implementation: () => boolean): () => boolean {
      const hadOwn = Object.prototype.hasOwnProperty.call(document, 'execCommand')
      const previous = document.execCommand
      document.execCommand = implementation as typeof document.execCommand
      restoreExecCommand = () => {
        if (hadOwn) document.execCommand = previous as typeof document.execCommand
        else delete (document as { execCommand?: unknown }).execCommand
      }
      return implementation
    }

    beforeEach(() => {
      writeText.mockReset().mockResolvedValue(undefined)
      vi.stubGlobal('navigator', { clipboard: { writeText } })
    })

    afterEach(() => {
      restoreExecCommand?.()
      restoreExecCommand = undefined
      vi.unstubAllGlobals()
      vi.useRealTimers()
    })

    it('puts the full envelope on the clipboard and confirms', async () => {
      const wrapper = mountAlert(writeFailed)
      await wrapper.find('.copy').trigger('click')
      await flushPromises()
      expect(writeText).toHaveBeenCalledExactlyOnceWith(WRITE_FAILED_ENVELOPE)
      expect(wrapper.find('.copy').text()).toBe('Copied')
      expect(wrapper.find('[role="status"]').text()).toBe('Error details copied to the clipboard.')
    })

    it('reverts the confirmation after a short delay', async () => {
      vi.useFakeTimers()
      const wrapper = mountAlert(writeFailed)
      const clicked = wrapper.find('.copy').trigger('click')
      await vi.advanceTimersByTimeAsync(0)
      await clicked
      expect(wrapper.find('.copy').text()).toBe('Copied')
      vi.advanceTimersByTime(2500)
      await nextTick()
      expect(wrapper.find('.copy').text()).toBe('Copy')
    })

    it('falls back to the legacy copy path when the clipboard API is missing', async () => {
      vi.stubGlobal('navigator', { clipboard: undefined })
      let textareaValue: string | undefined
      const execCommand = mockExecCommand(
        vi.fn(() => {
          textareaValue = document.querySelector('textarea')?.value
          return true
        }),
      )
      const wrapper = mountAlert(writeFailed)
      await wrapper.find('.copy').trigger('click')
      await flushPromises()
      // The fallback must copy the same envelope, not just run.
      expect(execCommand).toHaveBeenCalledWith('copy')
      expect(textareaValue).toBe(WRITE_FAILED_ENVELOPE)
      expect(document.querySelector('textarea')).toBeNull()
      expect(wrapper.find('.copy').text()).toBe('Copied')
    })

    it('falls back to the legacy path when writeText rejects', async () => {
      writeText.mockRejectedValueOnce(new Error('denied'))
      let textareaValue: string | undefined
      const execCommand = mockExecCommand(
        vi.fn(() => {
          textareaValue = document.querySelector('textarea')?.value
          return true
        }),
      )
      const wrapper = mountAlert(writeFailed)
      await wrapper.find('.copy').trigger('click')
      await flushPromises()
      expect(execCommand).toHaveBeenCalledOnce()
      expect(textareaValue).toBe(WRITE_FAILED_ENVELOPE)
      expect(wrapper.find('.copy').text()).toBe('Copied')
    })

    it('shows a failed state (label + announcement) when every path fails', async () => {
      writeText.mockRejectedValueOnce(new Error('denied'))
      mockExecCommand(vi.fn(() => false))
      const wrapper = mountAlert(writeFailed)
      await wrapper.find('.copy').trigger('click')
      await flushPromises()
      expect(wrapper.find('.copy').text()).toBe('Copy failed')
      expect(wrapper.find('[role="status"]').text()).toBe('Copying the error details failed.')
    })

    it('shows the failed state when the legacy path throws (no unhandled rejection)', async () => {
      vi.useFakeTimers()
      vi.stubGlobal('navigator', { clipboard: undefined })
      mockExecCommand(
        vi.fn(() => {
          throw new Error('SecurityError')
        }),
      )
      const wrapper = mountAlert(writeFailed)
      const clicked = wrapper.find('.copy').trigger('click')
      await vi.advanceTimersByTimeAsync(0)
      await clicked
      expect(wrapper.find('.copy').text()).toBe('Copy failed')
      expect(wrapper.find('[role="status"]').text()).toBe('Copying the error details failed.')
      // The failed feedback reverts like the copied one.
      vi.advanceTimersByTime(2500)
      await nextTick()
      expect(wrapper.find('.copy').text()).toBe('Copy')
      expect(wrapper.find('[role="status"]').text()).toBe('')
    })
  })
})

// The catalog side of the contract, mirrored from the spec §10 table
// (the same derivation errors.rs's own pinned registry test uses): the
// default message keys, the code→action-group table, and the one
// family-key override must all resolve — a new code or a remapped
// action fails here.

/** The twenty-two default `errors.<snake_case>` keys (`ErrorCode::message_key`). */
const DEFAULT_MESSAGE_KEYS = {
  E_SYNC_RUNNING: 'errors.sync_running',
  E_NOT_A_REPO: 'errors.not_a_repo',
  E_PROJECT_UNAVAILABLE: 'errors.project_unavailable',
  E_NO_WRITE_ACCESS: 'errors.no_write_access',
  E_TARGET_IS_DIR: 'errors.target_is_dir',
  E_TARGET_BROKEN_LINK: 'errors.target_broken_link',
  E_TARGET_OUTSIDE_ROOT: 'errors.target_outside_root',
  E_MARKERS_INVALID: 'errors.markers_invalid',
  E_NOT_UTF8: 'errors.not_utf8',
  E_BACKUP_FAILED: 'errors.backup_failed',
  E_DISK_FULL: 'errors.disk_full',
  E_FILE_LOCKED: 'errors.file_locked',
  E_WRITE_FAILED: 'errors.write_failed',
  E_VERIFY_FAILED: 'errors.verify_failed',
  E_CONTENT_RESERVED: 'errors.content_reserved',
  E_VALIDATION: 'errors.validation',
  E_DB_LOCKED: 'errors.db_locked',
  E_DB_CORRUPT: 'errors.db_corrupt',
  E_DB_TOO_NEW: 'errors.db_too_new',
  E_RESTORE_SOURCE_MISSING: 'errors.restore_source_missing',
  E_UPDATE_FAILED: 'errors.update_failed',
  E_INTERNAL: 'errors.internal',
} as const satisfies Record<ErrorCode, string>

/** The §10 user-action column as code → action group. */
const CODE_ACTIONS: Readonly<Record<ErrorCode, string>> = {
  E_SYNC_RUNNING: 'wait',
  E_NOT_A_REPO: 'pickRepoRoot',
  E_PROJECT_UNAVAILABLE: 'relocate',
  E_NO_WRITE_ACCESS: 'fixAccess',
  E_TARGET_IS_DIR: 'fixTarget',
  E_TARGET_BROKEN_LINK: 'fixTarget',
  E_TARGET_OUTSIDE_ROOT: 'fixTarget',
  E_MARKERS_INVALID: 'pasteMarkerBlock',
  E_NOT_UTF8: 'reencode',
  E_BACKUP_FAILED: 'fixCauseAndRetry',
  E_DISK_FULL: 'freeSpace',
  E_FILE_LOCKED: 'closeAndRetry',
  E_WRITE_FAILED: 'restoreFromBackup',
  E_VERIFY_FAILED: 'restoreFromBackup',
  E_CONTENT_RESERVED: 'removeMarkerLine',
  E_VALIDATION: 'fixField',
  E_DB_LOCKED: 'retry',
  E_DB_CORRUPT: 'dbRecovery',
  E_DB_TOO_NEW: 'updateApp',
  E_RESTORE_SOURCE_MISSING: 'pickAnotherCopy',
  E_UPDATE_FAILED: 'retry',
  E_INTERNAL: 'restart',
}

describe('errors catalog (en)', () => {
  const { t, te } = i18n.global

  it('resolves every registered default message key', () => {
    const missing = Object.values(DEFAULT_MESSAGE_KEYS).filter((key) => !te(key))
    expect(missing).toEqual([])
    // And they are real copy, not leaked key strings.
    expect(t('errors.write_failed')).toBe('Writing the target file failed')
  })

  it('maps every MVP code to its §10 action group (default key, no override)', () => {
    for (const [code, group] of Object.entries(CODE_ACTIONS)) {
      expect(errorActionKey(code as ErrorCode, DEFAULT_MESSAGE_KEYS[code as ErrorCode])).toBe(
        `errors.actions.${group}`,
      )
    }
  })

  it('overrides the §10 action for the UPD-004 family key only', () => {
    expect(errorActionKey('E_UPDATE_FAILED', 'errors.update_migration_failed')).toBe(
      'errors.actions.installPreviousVersion',
    )
    // The code's default key keeps the §10 group.
    expect(errorActionKey('E_UPDATE_FAILED', 'errors.update_failed')).toBe('errors.actions.retry')
    expect(ERROR_ACTION_OVERRIDES).toEqual({
      'errors.update_migration_failed': 'installPreviousVersion',
    })
  })

  it('overrides the form-presuming codes on a recovery surface only (T-438, D-395)', () => {
    // The exact-set pin: today exactly the form-presuming code joins
    // (the D-395 ruling) — a mutant widening the table or remapping
    // the group fails here.
    expect(ERROR_RECOVERY_ACTION_OVERRIDES).toEqual({ E_VALIDATION: 'dbRecovery' })
    expect(errorActionKey('E_VALIDATION', 'errors.validation', { recoverySurface: true })).toBe(
      'errors.actions.dbRecovery',
    )
    // Off a recovery surface — the two-arg callers' contract — the
    // same envelope keeps the §10 group.
    expect(errorActionKey('E_VALIDATION', 'errors.validation')).toBe('errors.actions.fixField')
    // A doable code stays on its own §10 row even on a recovery
    // surface (the table is partial by ruling).
    expect(errorActionKey('E_DISK_FULL', 'errors.disk_full', { recoverySurface: true })).toBe(
      'errors.actions.freeSpace',
    )
  })

  it('keeps the family-key override ahead of the recovery surface', () => {
    // UPD-004's instruction is the producer's documented "not the §10
    // row's prose" and stays honest in any mode (the D-395
    // precedence: family key, then recovery surface, then code group).
    expect(
      errorActionKey('E_UPDATE_FAILED', 'errors.update_migration_failed', {
        recoverySurface: true,
      }),
    ).toBe('errors.actions.installPreviousVersion')
  })

  it('ignores prototype-named message keys (own-property lookup only)', () => {
    // "toString" is inherited from Object.prototype: the override
    // lookup must miss it and fall back to the code's §10 group.
    expect(errorActionKey('E_WRITE_FAILED', 'toString')).toBe('errors.actions.restoreFromBackup')
  })

  it('resolves an action message for every §10 action group', () => {
    const groups = new Set([
      ...Object.values(ERROR_ACTION_GROUPS),
      ...Object.values(ERROR_ACTION_OVERRIDES),
      ...Object.values(ERROR_RECOVERY_ACTION_OVERRIDES),
    ])
    const missing = [...groups].filter((group) => !te(`errors.actions.${group}`))
    expect(missing).toEqual([])
  })

  it('resolves the no-write reassurance key for E_BACKUP_FAILED only (T-204, D-363)', () => {
    // The table is deliberately partial: exactly the codes whose
    // failure guarantees no file was changed join. The resolved key is
    // real catalog copy; a write-phase code resolves null (its files
    // DID change).
    expect(errorNoChangesKey('E_BACKUP_FAILED')).toBe('errors.noChanges.backup')
    expect(te('errors.noChanges.backup')).toBe(true)
    expect(errorNoChangesKey('E_WRITE_FAILED')).toBeNull()
    expect(errorNoChangesKey('E_VERIFY_FAILED')).toBeNull()
    // The exact-set pin: today exactly one code joins — a mutant
    // adding any other code to the table fails here.
    expect(Object.keys(ERROR_NO_CHANGES)).toEqual(['E_BACKUP_FAILED'])
  })
})

describe('the detailed backup error (T-204, BKP-005/009/S10/UI-011, D-363)', () => {
  // The REAL wire shape of a backup failure, transcribed from the
  // producer (the `backup_failed_envelope` shape in `sync/phase2.rs` over
  // `BackupError`'s Display, eunomia-fs/backup.rs): code, message_key,
  // params {project, path} (the wire's BTreeMap order, path first),
  // and details whose os_message is the COMPOSED BKP-005 line (name,
  // source, backups folder, cause, recommendation — the producer's own
  // format string and Display spelling, the `pro.yepbro.eunomiasync`
  // data root of data_dirs.rs; the copy path is the one staged value).
  // The staged literals below are the oracle: the AC ("the message
  // contains all the listed fields") is checked against them, never
  // against the component.
  const DATA_DIR = '/home/alice/.local/share/pro.yepbro.eunomiasync'
  const BACKUP_PROJECT = 'Alice'
  const BACKUP_SOURCE = '/home/alice/repo/AGENTS.md'
  const BACKUP_FOLDER = `${DATA_DIR}/backups/0197c0b1-0aaa-7000-8000-000000006666__alice`
  const BACKUP_COPY = `${BACKUP_FOLDER}/AGENTS.md.20261117T120000000Z.1a2b3c4d.bak`
  const BACKUP_OS_MESSAGE =
    `project ${BACKUP_PROJECT}: backing up ${BACKUP_SOURCE} into ${BACKUP_FOLDER} failed: ` +
    `cannot write the backup copy ${BACKUP_COPY}: Permission denied (os error 13). ` +
    'Fix the cause from the error text and run the sync again.'

  const backupFailed: AppErrorWire = {
    code: 'E_BACKUP_FAILED',
    message_key: 'errors.backup_failed',
    params: { path: BACKUP_SOURCE, project: BACKUP_PROJECT },
    details: { os_code: 13, os_kind: 'CopyFailed', os_message: BACKUP_OS_MESSAGE },
  }

  /** The exact JSON the Copy button must put on the clipboard. */
  const BACKUP_ENVELOPE = JSON.stringify(
    {
      code: 'E_BACKUP_FAILED',
      message_key: 'errors.backup_failed',
      params: { path: BACKUP_SOURCE, project: BACKUP_PROJECT },
      details: { os_code: 13, os_kind: 'CopyFailed', os_message: BACKUP_OS_MESSAGE },
    },
    null,
    2,
  )

  describe('the seven-field message (the AC: all the listed fields)', () => {
    let wrapper: VueWrapper
    beforeEach(() => {
      wrapper = mountAlert(backupFailed)
    })

    it('answers WHAT happened from the message key', () => {
      expect(atText(wrapper.find('.title'))).toBe('A backup could not be created or verified')
    })

    it('answers WHERE with the project name AND the source file path', () => {
      expect(rowValue(wrapper, 'Where')).toBe(`${BACKUP_PROJECT} — ${BACKUP_SOURCE}`)
    })

    it('answers WHY with the code, the OS code and the error type', () => {
      expect(rowValue(wrapper, 'Why')).toBe('E_BACKUP_FAILED — OS error 13 (CopyFailed)')
    })

    it('renders the composed Cause row with the backups folder path and the cause', () => {
      // BKP-005 demands the folder path and the cause explanation IN
      // the message (D-363's amendment): the line renders verbatim —
      // pinned equal to the staged producer line, its field substrings
      // pinned present — and inside the alert region (the message the
      // screen reader announces).
      expect(rowValue(wrapper, 'Cause')).toBe(BACKUP_OS_MESSAGE)
      const cause = rowValue(wrapper, 'Cause')
      expect(cause).toContain(BACKUP_FOLDER)
      expect(cause).toContain('cannot write the backup copy')
      expect(atText(wrapper.find('[role="alert"]').find('dd.cause'))).toBe(BACKUP_OS_MESSAGE)
      // The parity twin (review r1 P2-2).
      expect(wrapper.get('[role="alert"] dd.cause span[aria-hidden="true"]').text()).toBe(
        BACKUP_OS_MESSAGE,
      )
    })

    it('answers WHAT TO DO with the §10 recommendation', () => {
      expect(rowValue(wrapper, 'What to do')).toBe(
        'Fix the cause described in the error and try again.',
      )
    })

    it('states the no-write reassurance explicitly, inside the alert region', () => {
      // S10's success line ("no project file is changed") — stated,
      // not implied, and announced with the message.
      const alert = wrapper.find('[role="alert"]')
      const line = alert.find('.no-changes')
      expect(line.exists()).toBe(true)
      expect(atText(line)).toBe(
        'No project file was changed — the run stopped before the write step.',
      )
      // The parity twin (review r1 P2-2).
      expect(line.get('span[aria-hidden="true"]').text()).toBe(
        'No project file was changed — the run stopped before the write step.',
      )
      expect(alert.text()).toContain('No project file was changed')
    })

    it('keeps the full wire form in the collapsed envelope', () => {
      expect(wrapper.find('.envelope').text()).toBe(BACKUP_ENVELOPE)
    })
  })

  it('a non-backup envelope renders neither the Cause row nor the reassurance', () => {
    // The envelope-only rule stands for every other code (D-113), and
    // a write-phase failure DID change files — the no-write line would
    // lie there.
    const wrapper = mountAlert(writeFailed)
    expect(wrapper.findAll('dt').some((dt) => dt.text() === 'Cause')).toBe(false)
    expect(wrapper.find('.no-changes').exists()).toBe(false)
    // The raw OS message stays envelope-only (the pre-existing pin,
    // re-asserted beside the new rows).
    expect(wrapper.find('.facts').text()).not.toContain('Permission denied (os error 13)')
  })

  it('the code gate, not the error shape, decides: a CopyFailed kind under another code renders nothing', () => {
    // The negative that isolates the gate: the SAME details shape
    // (CopyFailed kind, a composed backup-shaped line) under a
    // write-phase code renders neither row — a mutant keying the Cause
    // row on os_kind instead of the code stays red here.
    const wrapper = mountAlert({
      ...writeFailed,
      details: { os_code: 13, os_kind: 'CopyFailed', os_message: BACKUP_OS_MESSAGE },
    })
    expect(wrapper.findAll('dt').some((dt) => atText(dt) === 'Cause')).toBe(false)
    expect(wrapper.find('.no-changes').exists()).toBe(false)
  })

  it('a backup envelope without the composed line renders no Cause row, reassurance stays', () => {
    // details and os_message are optional on the wire (hand-built
    // subsets): the row is honest about the absence, the code alone
    // still guarantees the no-write fact.
    const wrapper = mountAlert({
      ...backupFailed,
      details: { os_code: 13, os_kind: 'CopyFailed', os_message: null },
    })
    expect(wrapper.findAll('dt').some((dt) => atText(dt) === 'Cause')).toBe(false)
    expect(atText(wrapper.find('.no-changes'))).toBe(
      'No project file was changed — the run stopped before the write step.',
    )
  })

  it('a kind-only backup failure (no raw OS code) keeps every visible field', () => {
    // BKP-005's "OS code OR error type": NameFailed carries no errno —
    // the Why row names the kind alone, the Cause row still renders.
    // The composed line uses the producer's real NameFailed Display
    // ("the backup name was refused: …", backup.rs).
    const nameFailedMessage = `project ${BACKUP_PROJECT}: backing up ${BACKUP_SOURCE} into ${BACKUP_FOLDER} failed: the backup name was refused: the project name is not spellable. Fix the cause from the error text and run the sync again.`
    const wrapper = mountAlert({
      ...backupFailed,
      details: { os_code: null, os_kind: 'NameFailed', os_message: nameFailedMessage },
    })
    expect(rowValue(wrapper, 'Why')).toBe('E_BACKUP_FAILED — NameFailed')
    expect(rowValue(wrapper, 'Cause')).toContain('the backup name was refused')
    expect(wrapper.find('.no-changes').exists()).toBe(true)
  })
})
