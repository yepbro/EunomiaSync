/**
 * The page-side seam helpers for the S1/S2 project-flow specs (T-224).
 *
 * The native folder dialog cannot run in a browser, so every scenario
 * that needs a DETERMINISTIC pick stands the picker in at the facade
 * seam: `ipc.commands.dialogPickFolder` is replaced after the page has
 * loaded, through a dynamic import of the same `/src/ipc/index.ts`
 * module instance the running app loaded (same dev-server URL, same
 * module registry entry — the object the flows read at call time is
 * the one this patch mutates). The assumption holds for the suite's
 * shape (a fresh dev server per run, CI included); a LOCALLY REUSED
 * dev server that hot-updated the facade module would serve it under
 * a `?t=`-suffixed URL and the plain import would patch a stale
 * instance — re-start the server rather than reason around it. The same seam synthesizes the arms the
 * mock backend cannot answer for its documented no-filesystem limits —
 * `repoRootOffered`, the `E_NOT_A_REPO` rejection and the §6.9
 * write-access probe all need a real filesystem (`src/ipc/mock/
 * commands.ts`'s own header records the limits, and the AddProject
 * showcase's comment records the reading: "the filesystem arms … are
 * the spec tests', synthesized at the facade seam"). Everything else
 * in the specs is real: the mock's own `project_add_manual`,
 * `scan_start`/`scan_cancel`/`scan_commit`, the stores, the windows.
 *
 * The scan specs enter through the shell's REAL UI-012 empty state in
 * the zero-column world (set Z, playwright.config's fourth server,
 * port 1423 — T-583/D-521, superseding the showcase stand-in this
 * header used to record for every test): the empty state's "Scan
 * folder" button is the shell's ONLY scan control, and it renders only
 * when the served world has no active project columns. ONE surface
 * stays on the DEV showcase (`#screen=projects-scan`) riding the SAME
 * set-Z world: the re-entry tail (re-scan a tracked world → "Already
 * added", re-commit the re-offered path → no duplicate), because the
 * shell structurally has no second scan entry — after any commit the
 * empty state (and with it the only control) is gone. The showcase
 * runs the SAME `useScanFlow` composable, the same ScanDialog window
 * and the same region contract as App.vue, and its commit tail
 * refreshes the shell's own projects store (one app, one Pinia), so
 * the S2 success criterion — the matrix column, no duplicates — is
 * asserted on the shell itself.
 */
import type { Page } from '@playwright/test'
// Type-only, so Playwright's transformer erases it before the callback
// reaches the browser (babelBundle.js's preset-typescript, T-745): the
// stub answers are checked against the generated wire contract at
// `pnpm run typecheck` instead of at a red e2e leg (D-637).
import type * as Bindings from '../src/bindings'

/**
 * The facade's dev-server URL. A variable, not an import specifier:
 * the URL form is what the browser resolves against the served origin,
 * and the dynamic import then returns the ALREADY-LOADED module
 * instance (Vite serves one registry entry per URL), so the stubs
 * below patch the exact object the app's flows call through.
 */
const FACADE_URL = '/src/ipc/index.ts'

/**
 * The page-side shape of the facade the helpers rely on: the commands
 * carry the generated contract (`typeof Bindings.commands`), so every stub's
 * parameter list and wire answer are compiler-checked against
 * `src/bindings.ts` (T-745).
 */
type FacadeOnPage = {
  ipc: {
    commands: typeof Bindings.commands
    events: Record<string, { on: (listener: (payload: unknown) => void) => () => void }>
  }
}

/**
 * Stands the native folder picker in: the next (and every) "pick" the
 * flows make answers `pickedPath`. The mock's own deterministic pick
 * (`/home/dev/repos/picked-project-<store size>`) stays untouched when
 * a spec needs no specific folder (the S1 main test).
 */
export async function stubPickedFolder(page: Page, pickedPath: string): Promise<void> {
  await page.evaluate(
    ({ url, path }) =>
      import(url).then((mod) => {
        const { ipc } = mod as FacadeOnPage
        ipc.commands.dialogPickFolder = async () => path
      }),
    { url: FACADE_URL, path: pickedPath },
  )
}

/**
 * Synthesizes the PRJ-003 repository-root offer on EVERY
 * `accept_repo_root`-less add attempt: the answer reports the picked
 * folder's parent as the repository root, exactly the wire shape the
 * real backend answers for a folder inside a repo but not at its root
 * — since T-632/D-627 the internally tagged `ProjectAddResult` (tag
 * `outcome`, camelCase `repoRootOffered`, the variant carrying only
 * its `offered_root` payload; the old string-outcome-plus-Options
 * shape's `project: null`/`existing: null` arms are unrepresentable
 * now). The confirmed retry (any flagged call) falls through to the
 * REAL mock command, so the confirmed arm's add runs the actual
 * duplicate check and registers the row the columns refresh will
 * serve.
 */
export async function stubAddManualRootOffer(page: Page): Promise<void> {
  await page.evaluate(
    async ({ url }) => {
      const mod = (await import(url)) as FacadeOnPage
      const { ipc } = mod
      const real = ipc.commands.projectAddManual
      ipc.commands.projectAddManual = (
        path: string,
        acceptRepoRoot: boolean | null,
      ): Promise<Bindings.ProjectAddResult_Serialize> => {
        // The D-100 flag vocabulary is two members: the unflagged
        // attempt offers, the CONFIRMED retry carries `true` and falls
        // through to the real command. Any other flag (`false`) is a
        // contract breach this suite refuses to answer — a mutant
        // re-sending `false` fails here instead of passing green.
        if (acceptRepoRoot === null) {
          const root = path.replace(/\/[^/]+$/, '') || '/'
          // The T-632 tagged-union shape (CI 49378217874: this stub
          // still answered the retired `repo_root_offered` spelling,
          // the flow's switch hit its unknown-outcome default, and
          // the offer dialog never opened — the e2e half of that
          // run's red). Typed against the generated wire answer, so a
          // wire rename reddens `pnpm run typecheck` (T-745).
          const answer: Bindings.ProjectAddResult_Serialize = {
            outcome: 'repoRootOffered',
            offered_root: root,
          }
          return Promise.resolve(answer)
        }
        if (acceptRepoRoot === true) return real(path, acceptRepoRoot)
        throw new Error(`unexpected accept_repo_root flag: ${String(acceptRepoRoot)}`)
      }
    },
    { url: FACADE_URL },
  )
}

/**
 * Synthesizes the `.git` check's outright failure: the add command
 * rejects with the §7.10 envelope the real backend answers for a
 * folder that is not inside a Git repository (`E_NOT_A_REPO`, the
 * catalog key `errors.not_a_repo`), echoing the path the command
 * RECEIVED in `params` — the bounded Where fact the region alert
 * renders, so the assertion pins the received path, not a staged
 * literal.
 */
export async function stubAddManualNotARepo(page: Page): Promise<void> {
  await page.evaluate(
    async ({ url }) => {
      const mod = (await import(url)) as FacadeOnPage
      const { ipc } = mod
      ipc.commands.projectAddManual = (
        path: string,
      ): Promise<Bindings.ProjectAddResult_Serialize> => {
        const error: Bindings.AppError_Serialize = {
          code: 'E_NOT_A_REPO',
          message_key: 'errors.not_a_repo',
          params: { path },
          details: null,
        }
        return Promise.reject(error)
      }
    },
    { url: FACADE_URL },
  )
}

/**
 * Synthesizes the pick-time read refusal ("no read rights" on the add
 * path): the real command refuses an unreadable picked folder with
 * `E_PROJECT_UNAVAILABLE` carrying the OS facts (commands.rs — "a
 * probe the OS refused is E_PROJECT_UNAVAILABLE with the OS facts";
 * D-090's "could not check" is not "not a repo"), BEFORE anything is
 * added. This is a distinct surface from the §6.9 write-access
 * warning (that one adds the project and warns about the future
 * target file — see stubAddManualWriteWarning).
 *
 * `os_message` is the io error's `Display` text as the real producer
 * fills it through `ErrorDetails::from_io_error` (src-tauri/src/errors.rs:
 * `os_message: Some(bounded_os_message(&error.to_string()))`). The
 * spelling `Permission denied (os error 13)` is Linux-specific — like
 * the stub's own OS facts above (`os_code: 13`,
 * `os_kind: 'PermissionDenied'`), it mirrors the platform the suite
 * runs on rather than a portable contract.
 */
export async function stubPickUnreadable(page: Page): Promise<void> {
  await page.evaluate(
    async ({ url }) => {
      const mod = (await import(url)) as FacadeOnPage
      const { ipc } = mod
      ipc.commands.projectAddManual = (
        path: string,
      ): Promise<Bindings.ProjectAddResult_Serialize> => {
        const error: Bindings.AppError_Serialize = {
          code: 'E_PROJECT_UNAVAILABLE',
          message_key: 'errors.project_unavailable',
          params: { path },
          details: {
            os_code: 13,
            os_kind: 'PermissionDenied',
            os_message: 'Permission denied (os error 13)',
          },
        }
        return Promise.reject(error)
      }
    },
    { url: FACADE_URL },
  )
}

/**
 * Synthesizes the §6.9 write-access probe's refusal: the add SUCCEEDS
 * (the real mock command runs and registers the row) but the added
 * project's answer carries `folder_not_writable` — the folder exists
 * and is tracked, its write rights are broken. The real probe is
 * filesystem work the mock does not model (its `toAddedProject`
 * answers `null`, "writable", unconditionally).
 */
export async function stubAddManualWriteWarning(page: Page): Promise<void> {
  await page.evaluate(
    async ({ url }) => {
      const mod = (await import(url)) as FacadeOnPage
      const { ipc } = mod
      const real = ipc.commands.projectAddManual
      ipc.commands.projectAddManual = async (
        path: string,
        acceptRepoRoot: boolean | null,
      ): Promise<Bindings.ProjectAddResult_Serialize> => {
        const answer: Bindings.ProjectAddResult_Serialize = await real(path, acceptRepoRoot)
        if (answer.outcome === 'added' && answer.project !== null) {
          answer.project.write_access_warning = 'folder_not_writable'
        }
        return answer
      }
    },
    { url: FACADE_URL },
  )
}

/**
 * Arms the S2 cancellation through the app's own event seam: the first
 * `scan://progress` tick latches `scan_cancel` — the mock walk's
 * documented cancel seam ("the inter-step yield is the seam
 * `scanCancel` lands through"). The plain UI cannot click Cancel
 * mid-scan, because the mock walk's six steps are microtask work: the
 * whole walk settles inside the click's one task, before the browser
 * can dispatch another input event — the same "resolves inside
 * microtasks" fact the smoke spec records for the sync run. The
 * latched walk answers the payload-less `cancelled` outcome, the
 * flow's cancelled arm closes the window quietly and nothing is
 * published to the commit's discovered set.
 */
export async function armCancelOnFirstProgressTick(page: Page): Promise<void> {
  await page.evaluate(
    async ({ url }) => {
      const mod = (await import(url)) as FacadeOnPage
      const { ipc } = mod
      ipc.events.scanProgress.on(() => {
        void ipc.commands.scanCancel()
      })
    },
    { url: FACADE_URL },
  )
}

/**
 * Reads the tracked-projects truth through the app's own command
 * (`projects_list` over the active set) — the mock world's fact the
 * scan tests use beside the shell's rendered columns (the showcase
 * page IS the shell, and the real-entry tests render the same shell,
 * so the filter select and the matrix are the rendered truth; this
 * read is the belt for the window-level tests).
 */
export async function trackedProjectCount(page: Page): Promise<number> {
  return page.evaluate(
    async ({ url }) => {
      const mod = (await import(url)) as FacadeOnPage
      // `commands` carries the generated contract (`typeof Bindings.commands`),
      // so the call and its `projects_list` wire rows are
      // compiler-checked against `src/bindings.ts` (T-745).
      const projectsList = mod.ipc.commands.projectsList
      const rows: Bindings.ProjectColumnEntry_Serialize[] = await projectsList(false)
      return rows.length
    },
    { url: FACADE_URL },
  )
}
