/**
 * The page-side seam helpers for the sync specs (S7/S9/S10 + the DoD 8
 * and DoD 19 arms, T-226).
 *
 * Two seam kinds, both following the recorded project-flow-seam.ts
 * posture (T-224):
 *
 * 1. MOCK-ROW STAGING — the mock's own §5.7 marking posture: the row
 *    flags (`dirty`, `writeFails`, `targetMatchesBuild`, `scheme`) are
 *    the test-driven world state (src/ipc/mock/state.ts's docs record
 *    "UI tests stage their own worlds by editing the row directly"),
 *    and the availability twin `applyMockAvailability` applies a probe
 *    verdict the way the backend's check pass does and emits the real
 *    `state://project-availability` event the projects store folds.
 *    Staging stands in for the backend facts the mock cannot derive
 *    from a filesystem it does not have (build hashes, folder probes).
 *
 * 2. FACADE STUB — the one arm the mock `syncRun` documents as NOT
 *    modelled among this task's paths (the scheme-B preflight skip,
 *    `E_MARKERS_INVALID` — its recorded limit is "the build itself (no
 *    library state — the rows' verdict facts are the test-driven
 *    flags)", so its preflight cannot produce the code) is
 *    synthesized at the facade seam with the exact wire shape the real
 *    backend answers for a T-F4 world: the staged row `skipped` with
 *    the code, every other active row `written`, the counted `partial`
 *    verdict, and the one-run memory the two reads serve. The backup
 *    failure (S10) carries its own dedicated stub in
 *    `stubSyncRunBackupFailure` — its shape is the real command's
 *    documented rejection in the producer's own literals (the
 *    `backup_failed_envelope` format string, `error_kind`'s variant
 *    spelling, the `Details::Failure` journal JSON —
 *    src-tauri/src/sync_phase2.rs, the unit battery's transcription
 *    precedent in AppErrorAlert.spec.ts).
 *
 * Like project-flow-seam.ts, the stubs are installed after the page has
 * loaded (the dynamic import resolves the ALREADY-LOADED module
 * instance the app calls through), and everything else is real: the
 * stores, the events, the windows, the mappers, the panel.
 */
import type { Page } from '@playwright/test'
// Type-only, so Playwright's transformer erases it before the callback
// reaches the browser (babelBundle.js's preset-typescript, T-745): the
// stub answers are checked against the generated wire contract at
// `pnpm run typecheck` instead of at a red e2e leg (D-637).
import type * as Bindings from '../src/bindings'

/**
 * The facade's dev-server URL (project-flow-seam.ts's variable, not an
 * import specifier: the dynamic import returns the ALREADY-LOADED
 * module instance, so a stub patches the exact object the app's flows
 * call through).
 */
const FACADE_URL = '/src/ipc/index.ts'

/** The mock state module's URL (the row staging seam). */
const STATE_URL = '/src/ipc/mock/state.ts'

/**
 * The page-side shape of the facade module the helpers rely on: the
 * commands carry the generated contract (`typeof Bindings.commands`), so every
 * stub's parameter list and wire answer are compiler-checked against
 * `src/bindings.ts` (T-745).
 */
type FacadeOnPage = {
  ipc: {
    commands: typeof Bindings.commands
    events: Record<string, { on: (listener: (payload: unknown) => void) => () => void }>
  }
}

/**
 * The page-side shape of the mock state: exactly the members the
 * helpers touch, nothing more (the page module's real types are its
 * own; this file must not RUNTIME-import from src across the
 * dev-server boundary — it evaluates there. The bindings import above
 * is type-only and erased by the transformer, T-745).
 */
type StateOnPage = {
  mockState: () => {
    projects: Array<{
      id: string
      name: string
      state: 'active' | 'archived'
      path: string
      baseName: string
      scheme: 'A' | 'B' | 'C'
      sortOrder: number
      dirty: boolean
      writeFails: boolean
      targetMatchesBuild: boolean
      externalChanged: boolean
      fileDeleted: boolean
      lastSyncedAt: string | null
      available: boolean
    }>
    activity: Bindings.ActivityEntry_Serialize[]
    nextActivityId: number
    syncing: boolean
    lastSyncRun: { summary: Bindings.SyncRunSummary_Serialize; errorCode: string | null } | null
  }
  applyMockAvailability: (
    verdicts: ReadonlyArray<
      | { projectId: string; available: true }
      | { projectId: string; available: false; unavailableReason: string }
    >,
  ) => unknown
}

/** The row patch the staging helper applies to one mock project row. */
export type MockRowPatch = {
  /** DB-021's dirty verdict (the pill's and the dialog's fact). */
  dirty?: boolean
  /** The phase-3 refusal flag: the write step fails this row (S7 alt). */
  writeFails?: boolean
  /** The phase-1 step 5 arm: the target matches the build (`unchanged`). */
  targetMatchesBuild?: boolean
  /** The §6.2 scheme literal (the scheme-B skip arm stages 'B'). */
  scheme?: 'A' | 'B' | 'C'
  /** The §5.7 external-modified flag (clearing it unshadows a stamp). */
  externalChanged?: boolean
  /** The §5.7 target-deleted flag (clearing it unshadows a stamp). */
  fileDeleted?: boolean
}

/**
 * Stages one mock project row's flags (the §5.7 marking posture): the
 * patch merges into the row, the way a UI test's world-editing does.
 * Unknown project names throw page-side — a typo must fail loudly, not
 * stage a lookalike world.
 */
export async function stageMockRow(
  page: Page,
  projectName: string,
  patch: MockRowPatch,
): Promise<void> {
  await page.evaluate(
    async ({ url, name, patch }) => {
      const mod = (await import(url)) as StateOnPage
      const row = mod.mockState().projects.find((candidate) => candidate.name === name)
      if (row === undefined) throw new Error(`no mock row named ${name}`)
      Object.assign(row, patch)
    },
    { url: STATE_URL, name: projectName, patch: patch as Record<string, unknown> },
  )
}

/**
 * Fires the mock's dirty recalculation pass — the debounced pass the
 * backend's commit hook stands in for (the commit seam's twin, D-121):
 * the pass derives every active row's verdict and emits the real
 * `state://dirty` diff. This is the arrival path the S9 pill reads;
 * staging a row's flag alone moves nothing until a pass publishes it.
 */
export async function fireDirtyRecalc(page: Page): Promise<void> {
  await page.evaluate(
    async ({ url }) => {
      const mod = (await import(url)) as StateOnPage & {
        runMockDirtyRecalc: () => unknown
      }
      mod.runMockDirtyRecalc()
    },
    { url: STATE_URL },
  )
}

/** The mock's unavailable-reason vocabulary (the closed §5.7 set). */
export type MockUnavailableReason = 'missing' | 'not_a_directory' | 'not_readable' | 'no_git_entry'

/**
 * Stages a project's folder as unavailable the way the backend's
 * availability pass does: the verdict applies to the row AND the real
 * `state://project-availability` event emits over the mock bus, so the
 * projects store folds the marking exactly like production folds a
 * moved folder (D-09's computation, the store's own fold path).
 */
export async function stageUnavailable(
  page: Page,
  projectName: string,
  reason: MockUnavailableReason,
): Promise<void> {
  await page.evaluate(
    async ({ facadeUrl, stateUrl, name, reason }) => {
      const facade = (await import(facadeUrl)) as FacadeOnPage
      // `commands` carries the generated contract (`typeof Bindings.commands`),
      // so the call and its `projects_list` wire rows are
      // compiler-checked against `src/bindings.ts` (T-745).
      const projectsList = facade.ipc.commands.projectsList
      const rows: Bindings.ProjectColumnEntry_Serialize[] = await projectsList(false)
      const row = rows.find((candidate) => candidate.name === name)
      if (row === undefined) throw new Error(`no served project named ${name}`)
      const state = (await import(stateUrl)) as StateOnPage
      state.applyMockAvailability([
        { projectId: row.id, available: false, unavailableReason: reason },
      ])
    },
    { facadeUrl: FACADE_URL, stateUrl: STATE_URL, name: projectName, reason },
  )
}

/**
 * Synthesizes the pipeline's skip verdict for one project (the scheme-B
 * preflight skip the mock's phase 1 cannot produce — its recorded limit
 * is "the build itself (no library state)", so no marker check runs):
 * `sync_run` answers the pipeline's own verdict
 * fold — the staged row `skipped` with the given §10 code and the
 * class-only message, every OTHER active row `written` (a skip does not
 * stop the run, §9.4), the counted verdict over the rows, and the
 * one-run memory `sync_last_result` reads back (`lastSyncRun` — the
 * newest terminal run, the real pipeline's read-back shape). No write
 * happens anywhere: the mock has no filesystem, and a skipped row's
 * flags stay exactly as staged (OUT-020's keep).
 */
export async function stubSyncRunSkip(
  page: Page,
  skippedProjectName: string,
  errorCode: string,
  errorMessage: string,
): Promise<void> {
  await page.evaluate(
    async ({ facadeUrl, stateUrl, name, code, message }) => {
      const facade = (await import(facadeUrl)) as FacadeOnPage
      const state = (await import(stateUrl)) as StateOnPage
      const store = state.mockState()
      const real = facade.ipc.commands.syncRun
      if (real === undefined) throw new Error('syncRun missing from the facade')
      const stub: typeof Bindings.commands.syncRun = async (confirmEmpty) => {
        // The flag guard precedes everything (the real phase 0's first
        // act): with a run live, the typed refusal is the answer.
        if (store.syncing) {
          const running: Bindings.AppError_Serialize = {
            code: 'E_SYNC_RUNNING',
            message_key: 'errors.sync_running',
            params: {},
            details: null,
          }
          return Promise.reject(running)
        }
        store.syncing = true
        try {
          const rows = [...store.projects]
            .filter((row) => row.state === 'active')
            .sort((a, b) => a.sortOrder - b.sortOrder)
          // The mock's target-path spelling (`mockTargetPath` —
          // defined here: an evaluate callback serializes alone, no
          // module-scope helper travels with it).
          const targetPathSpelling = (row: {
            path: string
            baseName: string
            scheme: 'A' | 'B' | 'C'
          }): string => {
            const fileName =
              row.scheme === 'C' ? row.baseName.replace(/\.md$/, '.project.md') : row.baseName
            return `${row.path.replace(/\/$/, '')}/${fileName}`
          }
          const runId = `t226-skip-${store.nextActivityId}`
          const startedAt = new Date().toISOString()
          const projects: Bindings.SyncRunProjectEntry_Serialize[] = rows.map((row) => {
            if (row.name === name) {
              return {
                project_id: row.id,
                status: 'skipped',
                target_path: targetPathSpelling(row),
                error_code: code,
                error_message: message,
              }
            }
            return {
              project_id: row.id,
              status: 'written',
              target_path: targetPathSpelling(row),
              error_code: null,
              error_message: null,
            }
          })
          const written = projects.filter((entry) => entry.status === 'written').length
          const skipped = projects.filter((entry) => entry.status === 'skipped').length
          // The counted finish (§9.4 phase 4 step 3, the real stand-in's
          // own rule): written+unchanged are the good half — all good
          // `success`, none `failed`, between `partial`.
          const good = written
          const verdict = good === projects.length ? 'success' : good === 0 ? 'failed' : 'partial'
          const summary: Bindings.SyncRunSummary_Serialize = {
            run_id: runId,
            verdict,
            started_at: startedAt,
            finished_at: new Date().toISOString(),
            projects_total: projects.length,
            projects_written: written,
            projects_unchanged: 0,
            projects_skipped: skipped,
            projects_failed: 0,
            details: null,
            projects,
          }
          // The one-run memory the two sync reads serve (the real
          // pipeline commits the run rows the read then serves — the
          // same fold, one shape). The run-level code stays null: the
          // stub's stop is a per-row skip, not an error abort.
          store.lastSyncRun = { summary, errorCode: null }
          void confirmEmpty
          const answer: Bindings.SyncRunOutcome_Serialize = { outcome: 'completed', summary }
          return answer
        } finally {
          store.syncing = false
        }
      }
      facade.ipc.commands.syncRun = stub
    },
    {
      facadeUrl: FACADE_URL,
      stateUrl: STATE_URL,
      name: skippedProjectName,
      code: errorCode,
      message: errorMessage,
    },
  )
}

/**
 * Stands in for the real backup failure (S10, §9.4 phase 2 step 2) with
 * the real command's documented answer shape, verified against
 * src-tauri/src/sync_phase2.rs:
 *
 * - `sync_run` REJECTS with the typed `E_BACKUP_FAILED` envelope whose
 *   `params` name the failing project and source path and whose
 *   `details` carry BKP-005's field list (the OS code and kind beside
 *   the composed cause line — "the caller hears the typed
 *   E_BACKUP_FAILED envelope");
 * - the `sync.run_aborted` entry journals (S10's "cancel entry"):
 *   error/error, the `sync_run` entity, the failing project in the
 *   project column;
 * - the run row aborts `aborted` with the run-level code, every
 *   non-skipped project row resetting to `not_started` — the one-run
 *   memory `sync_last_result` reads back carries exactly that summary;
 * - NOTHING else moves: no row flag, no stamp — "no target file is
 *   touched" is the phase-2 stop's own guarantee, and the stub writes
 *   none of the rows (the success criterion is asserted against the
 *   staged world's unchanged facts).
 */
export async function stubSyncRunBackupFailure(
  page: Page,
  failingProjectName: string,
  options?: { once?: boolean },
): Promise<void> {
  await page.evaluate(
    async ({ facadeUrl, stateUrl, name, once }) => {
      const facade = (await import(facadeUrl)) as FacadeOnPage
      const state = (await import(stateUrl)) as StateOnPage
      const store = state.mockState()
      const real = facade.ipc.commands.syncRun
      if (real === undefined) throw new Error('syncRun missing from the facade')
      let failed = false
      const stub: typeof Bindings.commands.syncRun = async (...args) => {
        // The fail-once arm (the §10 remedy's own flow — "fix the
        // cause and retry"): the first call rejects with the typed
        // envelope, later calls fall through to the REAL mock run.
        if (once && failed) return real(...args)
        failed = true
        if (store.syncing) {
          const running: Bindings.AppError_Serialize = {
            code: 'E_SYNC_RUNNING',
            message_key: 'errors.sync_running',
            params: {},
            details: null,
          }
          return Promise.reject(running)
        }
        store.syncing = true
        try {
          const rows = [...store.projects]
            .filter((row) => row.state === 'active')
            .sort((a, b) => a.sortOrder - b.sortOrder)
          // The mock's target-path spelling (`mockTargetPath` —
          // defined here: an evaluate callback serializes alone, no
          // module-scope helper travels with it).
          const targetPathSpelling = (row: {
            path: string
            baseName: string
            scheme: 'A' | 'B' | 'C'
          }): string => {
            const fileName =
              row.scheme === 'C' ? row.baseName.replace(/\.md$/, '.project.md') : row.baseName
            return `${row.path.replace(/\/$/, '')}/${fileName}`
          }
          const failing = rows.find((row) => row.name === name)
          if (failing === undefined) throw new Error(`no mock row named ${name}`)
          const runId = `t226-backup-${store.nextActivityId}`
          const startedAt = new Date().toISOString()
          const sourcePath = targetPathSpelling(failing)
          // The producer's composed BKP-005 line (backup_failed_envelope's
          // exact format string, src-tauri/src/sync_phase2.rs — the
          // project NAME, the source path, the project's backups folder
          // `<data>/backups/<id>__<slug>`, the BackupError Display, the
          // producer's own recommendation suffix) and the error KIND the
          // producer answers for a failed copy: `CopyFailed`
          // (error_kind()'s variant name — an io::ErrorKind spelling like
          // StorageFull is never emitted under this code; the errno-28
          // pin is sync_phase2_tests.rs's). The stub composes the SAME
          // literals the real backend would answer for this staged row —
          // the slug spelling of the served fixture name included.
          const dataDir = '/home/dev/.local/share/pro.yepbro.eunomiasync'
          const slug = name.toLowerCase().replace(/\s+/g, '-')
          const backupsFolder = `${dataDir}/backups/${failing.id}__${slug}`
          const copyPath = `${backupsFolder}/${failing.baseName}.20261117T120000000Z.1a2b3c4d.bak`
          const causeLine =
            `project ${name}: backing up ${sourcePath} into ${backupsFolder} failed: ` +
            `cannot write the backup copy ${copyPath}: No space left on device (os error 28). ` +
            'Fix the cause from the error text and run the sync again.'
          // The real pipeline's stop shape (sync_phase2.rs): the
          // already-decided verdicts KEEP their rows (the abort resets
          // the undecided rest to `not_started` — reset_projects_not_started's
          // non-skipped clause), the run row finishes `aborted` with the
          // run-level code, the run row's details line the class-only
          // abort fact in the producer's own spelling ("project <id>:
          // <error>").
          const projects: Bindings.SyncRunProjectEntry_Serialize[] = rows.map((row) => ({
            project_id: row.id,
            status: 'not_started',
            target_path: targetPathSpelling(row),
            error_code: null,
            error_message: null,
          }))
          const finishedAt = new Date().toISOString()
          // The abort's own journal entry (the real pipeline's
          // `sync.run_aborted`: error/error, the sync_run entity, the
          // failing project in the project column, the run id, the
          // Details::Failure JSON — the code, the FAILING SOURCE path,
          // the OS code; sync_phase2.rs clones `failed.source` — the
          // resolved target file — into the entry, its integration
          // oracle pinning the same three keys).
          const entry: Bindings.ActivityEntry_Serialize = {
            id: store.nextActivityId++,
            ts: finishedAt,
            level: 'error',
            visibility: 'user',
            action: 'sync.run_aborted',
            entity_type: 'sync_run',
            entity_id: runId,
            project_id: failing.id,
            sync_run_id: runId,
            result: 'error',
            details: JSON.stringify({
              code: 'E_BACKUP_FAILED',
              path: sourcePath,
              os_code: 28,
            }),
          }
          store.activity.push(entry)
          // The run row's class-only details cell in the producer's own
          // spelling (sync_phase2.rs's abort_details: "project <uuid>:
          // <BackupError Display>" — no project NAME text, SEC-008; the
          // structured BKP-005 fields travel only in the envelope).
          const errorDisplay =
            `cannot write the backup copy ${copyPath}: ` + 'No space left on device (os error 28)'
          const summary: Bindings.SyncRunSummary_Serialize = {
            run_id: runId,
            verdict: 'aborted',
            started_at: startedAt,
            finished_at: finishedAt,
            projects_total: projects.length,
            projects_written: 0,
            projects_unchanged: 0,
            projects_skipped: 0,
            projects_failed: 0,
            details: `project ${failing.id}: ${errorDisplay}`,
            projects,
          }
          store.lastSyncRun = { summary, errorCode: 'E_BACKUP_FAILED' }
          // The command's own answer: the typed rejection (the run
          // row's truth is the read-back's, the answer carries no
          // summary — D-138's Err shape).
          const error: Bindings.AppError_Serialize = {
            code: 'E_BACKUP_FAILED',
            message_key: 'errors.backup_failed',
            params: { project: name, path: sourcePath },
            details: {
              os_code: 28,
              os_kind: 'CopyFailed',
              os_message: causeLine,
            },
          }
          return Promise.reject(error)
        } finally {
          store.syncing = false
        }
      }
      facade.ipc.commands.syncRun = stub
    },
    {
      facadeUrl: FACADE_URL,
      stateUrl: STATE_URL,
      name: failingProjectName,
      once: options?.once === true,
    },
  )
}
