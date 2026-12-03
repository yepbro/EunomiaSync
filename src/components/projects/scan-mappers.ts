// The scan answer's wire → view-model mapping (T-158, PRJ-002): the
// completed `scan_start` answer's two lists — the classified
// repositories and the walker's skips — fold into the three groups the
// window renders (New / Already added / Skipped).
//
// The boundary rules (the 2026-11-26 architecture review, per the
// stores' precedent): the mapping is pure and table-tested, nothing
// raw crosses into the window's state, and the closed vocabularies map
// through total tables — the wire's `ScanClassWire`/`ScanSkipReason`
// spelling differs from the window's display vocabulary (the catalog
// keys are worded for the user: "submodule or worktree", "non-UTF-8
// path"), and every member of either wire vocabulary has its view
// member (exhaustive arms; a wire member arriving without a map row
// is a contract drift the compiler names).
//
// Display order: the wire docs delegate it to the UI ("the UI sorts
// for display" — walk order is unspecified beyond parent-before-
// child), so each group sorts by path code-unit order — deterministic
// across runs and platforms, stable under the walker's delivery.
// Row name is the path's final segment (the seed's demo rows carried
// the same split: a display name beside the full path).
import type {
  ScanRunOutcomeWire,
  ScanSkipReason,
  ScanSkipWire,
  ScannedRepository as ScannedRepositoryWire,
} from '../../ipc/contract'

/** One "New" row of the scan results (PRJ-006: a repository to add). */
export type ScanNewRowView = {
  /** The repository's canonical path — the selection's identity. */
  readonly path: string
  /** The display name (the path's final segment). */
  readonly name: string
}

/** One "Already added" row (no checkbox — PRJ-002). */
export type ScanKnownRowView = {
  readonly path: string
  readonly name: string
}

/**
 * The closed skip-reason vocabulary the window renders (PRJ-002's
 * list): the walker's four reasons plus the two repository classes
 * that land in the Skipped group ("archived or in exclusions" is a
 * repository's class on the wire, carried on the rows, not a skip —
 * the ScanSkipReason doc). The badge wording and the fix hint are
 * catalog copy keyed by this value.
 */
export type ScanSkipViewReason =
  'excluded' | 'submodule' | 'noAccess' | 'nonUtf8' | 'archived' | 'inExclusions'

/** One "Skipped" row: the path, the reason and, for the access
 * refusals, the OS code the fix-it hint quotes (PRJ-007's literal:
 * "with the OS code"; the wire doc: "the OS code the UI's fix-it
 * hint quotes" — null on every reason that is a fact about a name or
 * the text, and on the class-driven rows, which carry no OS event). */
export type ScanSkipRowView = {
  readonly path: string
  readonly reason: ScanSkipViewReason
  readonly osCode: number | null
}

/** The three result groups (PRJ-002), as the window's state carries them. */
export type ScanResultsView = {
  readonly newRows: readonly ScanNewRowView[]
  readonly knownRows: readonly ScanKnownRowView[]
  readonly skippedRows: readonly ScanSkipRowView[]
}

/** The path's final segment (the display name; a root-level path's
 * slash-trimmed remainder). */
function pathName(path: string): string {
  const segments = path.split('/')
  return segments[segments.length - 1] ?? path
}

/** Sorts rows by path, code-unit order (reading 8): the wire leaves
 * display order to the UI. */
function byPath<T extends { readonly path: string }>(rows: readonly T[]): readonly T[] {
  return [...rows].sort((left, right) =>
    left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
  )
}

/** Folds the completed answer's classified repositories into the New
 * and Already added groups and the class-driven half of Skipped.
 * Total over `ScanClassWire` — the default arm's `never` is the
 * totality guarantee (reading 8). */
function groupRepositories(repositories: readonly ScannedRepositoryWire[]): {
  newRows: readonly ScanNewRowView[]
  knownRows: readonly ScanKnownRowView[]
  classSkipped: readonly ScanSkipRowView[]
} {
  const newRows: ScanNewRowView[] = []
  const knownRows: ScanKnownRowView[] = []
  const classSkipped: ScanSkipRowView[] = []
  for (const repository of repositories) {
    switch (repository.class) {
      case 'new':
        newRows.push({ path: repository.path, name: pathName(repository.path) })
        break
      case 'known':
        knownRows.push({ path: repository.path, name: pathName(repository.path) })
        break
      case 'archived':
        classSkipped.push({ path: repository.path, reason: 'archived', osCode: null })
        break
      case 'excluded':
        classSkipped.push({ path: repository.path, reason: 'inExclusions', osCode: null })
        break
      default: {
        // The closed class vocabulary is the wire contract; a new
        // member must fail the build here, not render unclassified.
        // The never guard stays the compile-time gate (the `void`
        // read marks the variable used); the message is class-only —
        // the raw wire text never interpolates (rule 8, D-452).
        const exhaustive: never = repository.class
        void exhaustive
        throw new Error('scan answer carried an unknown repository class')
      }
    }
  }
  return { newRows, knownRows, classSkipped }
}

/** The walker's skip reason → the window's reason wording key.
 * Total over `ScanSkipReason` (reading 8). */
const SKIP_REASON_VIEW: Record<ScanSkipReason, ScanSkipViewReason> = {
  excluded: 'excluded',
  submodule_or_worktree: 'submodule',
  not_utf8: 'nonUtf8',
  access: 'noAccess',
}

/** Folds the walker's skips into the reason-driven half of Skipped,
 * carrying the OS code the hint quotes (PRJ-007). */
function mapSkips(skipped: readonly ScanSkipWire[]): readonly ScanSkipRowView[] {
  return skipped.map((row) => ({
    path: row.path,
    reason: SKIP_REASON_VIEW[row.reason],
    osCode: row.os_code ?? null,
  }))
}

/**
 * Maps a COMPLETED `scan_start` answer onto the three groups (PRJ-002).
 * The cancelled arm never reaches here — the flow folds outcomes by
 * their discriminant, and `cancelled` closes the window (nothing is
 * rendered); passing it is a flow bug this function refuses loudly
 * rather than answering empty groups (a silent empty answer would
 * read as "the scan found nothing").
 */
export function toScanResults(
  answer: Extract<ScanRunOutcomeWire, { outcome: 'completed' }>,
): ScanResultsView {
  const { newRows, knownRows, classSkipped } = groupRepositories(answer.repositories)
  return {
    newRows: byPath(newRows),
    knownRows: byPath(knownRows),
    skippedRows: byPath([...classSkipped, ...mapSkips(answer.skipped)]),
  }
}
