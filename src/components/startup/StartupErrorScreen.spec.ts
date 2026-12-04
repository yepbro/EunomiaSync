// The startup-refusal screen's pins (T-220, the AC's oracle half): the
// screen renders ONE §7.10 envelope through the landed message_key
// machinery — the too-new arm's title interpolates both schema
// versions and its §10 action row is the update-the-app advice (DB-004's
// sentence); the migration arm's title is the rolled-back sentence and
// its action row interpolates the pre-migration copy's path (UPD-004's
// "pointing to the copy" — the one sanctioned family-key override);
// the where row names the database path; the operation context line
// and the screen's heading render. The fixtures are the producers' own
// wire forms (db.rs DbInitError::app_error — D-332's envelope
// reading), not test inventions; the oracles are the catalog's §10
// sentences and the wire values, not the component's internals.
import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import StartupErrorScreen from './StartupErrorScreen.vue'
import { i18n } from '../../i18n'
import type { AppErrorWire } from '../../ipc'

const DB_PATH = '/home/dev/.local/share/eunomiasync/db/eunomiasync.sqlite3'
const BACKUP_PATH =
  '/home/dev/.local/share/eunomiasync/db-backups/pre-migration-v7-20261129T101500Z.sqlite3'

/** The too-new gate's typed envelope (db.rs TooNew → app_error). */
const tooNewEnvelope: AppErrorWire = {
  code: 'E_DB_TOO_NEW',
  message_key: 'errors.db_too_new',
  params: {
    path: DB_PATH,
    database_schema_version: '7',
    app_schema_version: '6',
  },
  details: null,
}

/** The migration failure's typed envelope (db.rs Migration → app_error). */
const migrationEnvelope: AppErrorWire = {
  code: 'E_UPDATE_FAILED',
  message_key: 'errors.update_migration_failed',
  params: {
    path: DB_PATH,
    backup_path: BACKUP_PATH,
  },
  details: null,
}

const mounted: VueWrapper[] = []

const mountScreen = (error: AppErrorWire): VueWrapper => {
  const wrapper = mount(StartupErrorScreen, {
    props: { error },
    global: { plugins: [i18n] },
  })
  mounted.push(wrapper)
  return wrapper
}

afterEach(() => {
  while (mounted.length > 0) mounted.pop()?.unmount()
})

/** The alert's fact rows, in DOM order: where (when present), why,
 * action — each read through its parity name span (D-492), which must
 * stay visible to AT (the doubly-hidden guard, review r1 P2-2). */
const factValues = (wrapper: VueWrapper): string[] =>
  wrapper.findAll('.app-error .facts dd').map((dd) => {
    const span = dd.get('.visually-hidden')
    expect(span.attributes('aria-hidden')).toBeUndefined()
    return span.text()
  })

describe('StartupErrorScreen — the §10 startup-refusal message (T-220)', () => {
  it('renders its heading and the operation context over the envelope', () => {
    const wrapper = mountScreen(tooNewEnvelope)
    expect(wrapper.find('h1.startup-error-title').text()).toBe('Cannot open the database')
    // The parity name span (D-492): the AT-read context line.
    expect(wrapper.get('.app-error .context .visually-hidden').text()).toBe(
      'Opening the database at startup failed.',
    )
  })

  it('the too-new arm: the title interpolates both schema versions (the message_key text)', () => {
    const wrapper = mountScreen(tooNewEnvelope)
    // The parity name span (D-492): the title's AT-read text — the
    // catalog line itself (the ⚠ icon is presentational, never part
    // of the name).
    expect(wrapper.get('.app-error .title .visually-hidden').text()).toBe(
      'The database uses schema 7, but this app supports only 6',
    )
  })

  it('the too-new arm: the §10 action row is the update-the-app advice', () => {
    const wrapper = mountScreen(tooNewEnvelope)
    // The facts' rows: where (the path), why (the code), action.
    const values = factValues(wrapper)
    expect(values[values.length - 1]).toBe('Update the app to a newer version.')
  })

  it('the migration arm: the action row carries the pre-migration copy path (UPD-004)', () => {
    const wrapper = mountScreen(migrationEnvelope)
    expect(wrapper.get('.app-error .title .visually-hidden').text()).toBe(
      'A database migration failed and was rolled back; the app did not change the database',
    )
    const values = factValues(wrapper)
    expect(values[values.length - 1]).toBe(
      `Install the previous app version, or update to a fixed release. The pre-migration copy of the database is at ${BACKUP_PATH}.`,
    )
  })

  it('the where row names the database path (both arms)', () => {
    const tooNewWrapper = mountScreen(tooNewEnvelope)
    expect(factValues(tooNewWrapper)[0]).toBe(DB_PATH)
    const migrationWrapper = mountScreen(migrationEnvelope)
    expect(factValues(migrationWrapper)[0]).toBe(DB_PATH)
  })
})
