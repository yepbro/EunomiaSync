// The Activity window's filter model and fetch orchestration
// (T-213, D-302 readings 7–10).
//
// The FILTERS live at module scope: the dialog unmounts on close
// (the T-149 mount-on-demand), so component state cannot survive a
// reopening — the card requires exactly that survival. Every caller
// of `useActivityFilters()` reads and writes the same refs (the
// BaseModal stacked-registry singleton posture); the app restart is
// the reset. The preset CHOICE persists, while the derived date
// bounds recompute at query time from the current clock (reading 8).
//
// The FETCH state is per-window: `useActivityWindow()` creates fresh
// refs each mount and runs `activity_list` under a generation gate —
// a superseded read (a filter changed mid-flight, a reopen racing a
// stale answer) installs nothing (the settings store's T-154 rule,
// local to this window). The envelope posture is the house one: a
// §7.10 envelope lands in the caller's error surface; a rejection
// that is not an envelope marks nothing (a wiring bug, the projects
// store's quiet posture).
//
// The query carries `include_diagnostic: false` explicitly (LOG-005:
// diagnostics never surface without the explicit request), one page
// of `ACTIVITY_PAGE_LIMIT` rows at `offset: 0` — the window never
// pretends to show more than the page serves (the caller renders the
// truncation notice from `total`, D-302 reading 7). The pager
// (T-427, D-376) fetches the NEXT page under the same gate and
// appends: the offset is the served count (reading 2), the rows
// concatenate in the wire's order (reading 3), and a refused page
// keeps the reading-10 posture with the retry standing.

import { ref, type Ref } from 'vue'
import { ipc, type AppErrorWire } from '../../ipc'
import type { ActivityEntry, ActivityListQuery, ProjectColumnEntry } from '../../bindings'
import { actionsOfGroup, type ActivityGroup, type ActivityResult } from './activity-catalog'
/** The wire's page maximum (the request DTO's `1..=MAX_PAGE_LIMIT`;
 * the mock's validation mirrors 1..=500 — one owner per side, the
 * D-287 pairing posture). */
export const ACTIVITY_PAGE_LIMIT = 500

/** The date presets, in the §7.7 UI row's option order. */
export type ActivityDatePreset = 'all' | '7d' | 'today'

/** The filter model: one ref per §7.7 filter dimension. */
export type ActivityFilters = {
  /** The date preset's CHOICE (the bounds derive at query time). */
  readonly datePreset: Ref<ActivityDatePreset>
  /** The project id, or 'all' for no project filter. */
  readonly projectId: Ref<string>
  /** The type group, or 'all'. */
  readonly group: Ref<ActivityGroup | 'all'>
  /** The result, or 'all'. */
  readonly result: Ref<ActivityResult | 'all'>
}

// The module-singleton filter state (see the module notes): every
// mount of the window — and every reopen — shares it.
const datePreset = ref<ActivityDatePreset>('all')
const projectId = ref<string>('all')
const group = ref<ActivityGroup | 'all'>('all')
const result = ref<ActivityResult | 'all'>('all')

/**
 * The shared filter model (D-302 reading 9): the refs live at module
 * scope, so the filters survive the window's unmount/reopen cycle by
 * construction. Tests reset them through the same refs.
 */
export function useActivityFilters(): ActivityFilters {
  return { datePreset, projectId, group, result }
}

/** Builds the DB-002 UTC string of an instant (`toISOString`'s
 * millisecond form — the request DTO's named bound shape). */
function db002(instant: Date): string {
  return instant.toISOString()
}

/** The preset's inclusive bounds: null where the preset is open. */
/**
 * The preset's inclusive bounds: null where the preset is open. The
 * exhaustive switch (a never-default, not a catch-all) keeps a future
 * preset from silently meaning "Today" (round-1 P3-7).
 */
function presetBounds(
  preset: ActivityDatePreset,
  now: Date,
): { from: string | null; to: string | null } {
  switch (preset) {
    case 'all':
      return { from: null, to: null }
    case '7d': {
      // The rolling week (the demo's minutesBack rule): from now −
      // 7×24h, open above.
      return { from: db002(new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)), to: null }
    }
    case 'today': {
      // "Today" = the local calendar day: inclusive from the local
      // midnight through one millisecond before the NEXT midnight —
      // built through the local-date constructor so a DST-transition
      // day (a 23- or 25-hour day) bounds exactly the calendar day,
      // not a 24-hour span from it (round-1 P3-6).
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
      const nextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
      return { from: db002(start), to: db002(new Date(nextDay.getTime() - 1)) }
    }
    default: {
      const exhaustive: never = preset
      throw new Error(`unhandled activity date preset: ${String(exhaustive)}`)
    }
  }
}

/**
 * The `activity_list` query for the current filters (every field
 * combining with AND on the wire): the preset bounds, the project id,
 * the group's action members, the result — null where the filter is
 * at rest. `now` is the query moment (the caller's clock; the fetch
 * passes a fresh `Date`). `offset` skips the already-served rows for
 * the pager (D-376 reading 2); the at-rest fetch reads the default 0.
 */
export function buildActivityQuery(
  filters: ActivityFilters,
  now: Date,
  offset = 0,
): ActivityListQuery {
  const bounds = presetBounds(filters.datePreset.value, now)
  return {
    from_ts: bounds.from,
    to_ts: bounds.to,
    project_id: filters.projectId.value === 'all' ? null : filters.projectId.value,
    actions: filters.group.value === 'all' ? null : actionsOfGroup(filters.group.value),
    result: filters.result.value === 'all' ? null : filters.result.value,
    include_diagnostic: false,
    limit: ACTIVITY_PAGE_LIMIT,
    offset,
  }
}

/**
 * Is this rejection the §7.10 envelope the contract promises? The
 * established discriminative guard — the shared extraction landed
 * as the facade's `asAppErrorWire` (src/ipc/index.ts, the
 * ArchivedProjectsDialog's import); a non-envelope rejection is a
 * wiring bug, not a presentable error.
 */
function asActivityError(value: unknown): AppErrorWire | null {
  if (typeof value !== 'object' || value === null) return null
  const candidate = value as { code?: unknown; message_key?: unknown; params?: unknown }
  const paramsIsRecord =
    typeof candidate.params === 'object' &&
    candidate.params !== null &&
    !Array.isArray(candidate.params)
  return typeof candidate.code === 'string' &&
    typeof candidate.message_key === 'string' &&
    paramsIsRecord
    ? (value as AppErrorWire)
    : null
}

/** The window's per-mount state and controls. */
export type ActivityWindow = {
  /** The current page's rows, newest first (the wire's own order). */
  readonly rows: Ref<readonly ActivityEntry[]>
  /** How many entries the filters match in total (the wire's meta). */
  readonly total: Ref<number>
  /** A fetch is in flight (or not yet settled on this mount). */
  readonly loading: Ref<boolean>
  /** The journal read's §7.10 envelope, when the contract held. */
  readonly journalError: Ref<AppErrorWire | null>
  /** A journal read FAILED — set whatever the rejection was (the
   * settings store's loadFailed split): the body's "nothing matches"
   * claim never renders over a failed read. */
  readonly journalFailed: Ref<boolean>
  /** The served view no longer answers the current filters (a
   * refresh failed after a view was served): the pager's button and
   * status line stand down until a read lands. A failed PAGER does
   * not raise it — its view stays live with the retry standing. */
  readonly stale: Ref<boolean>
  /** The projects read's §7.10 envelope, when the contract held. */
  readonly projectsError: Ref<AppErrorWire | null>
  /** The tracked projects, ALL states (the name table); the active
   * subset is the filter's options (D-302 reading 6). */
  readonly projects: Ref<readonly ProjectColumnEntry[]>
  /** Runs the fetch for the current filters under the generation
   * gate (the query moment is now). */
  readonly refresh: () => Promise<void>
  /** A pager fetch is in flight (the Load-more button's announced
   * resting state — T-507/D-447: the rest is `aria-disabled`, never a
   * native disable). Mutually exclusive with `loading` by construction:
   * every fetch bump clears both flags first (`supersede`), each
   * flight then raises only its own. */
  readonly loadingMore: Ref<boolean>
  /** Fetches the NEXT page at the served count and appends it under
   * the same generation gate (D-376 readings 1–3); a refusal keeps
   * the served view and the error posture of `refresh`. */
  readonly loadMore: () => Promise<void>
  /** Reads the projects once per mount (the options and the name
   * table; a failure records its envelope, not a throw). */
  readonly loadProjects: () => Promise<void>
}

/** Creates the window's per-mount fetch state (see the module notes
 * on the generation gate and the envelope posture). */
export function useActivityWindow(): ActivityWindow {
  const rows = ref<readonly ActivityEntry[]>([])
  const total = ref(0)
  const loading = ref(true)
  const loadingMore = ref(false)
  const journalError = ref<AppErrorWire | null>(null)
  const journalFailed = ref(false)
  /** The served view no longer answers the current filters: a
   * REFRESH failed after a view was served (its rows and total stay
   * the previous fetch's — the gate installs nothing), so the pager's
   * claims and its button stand down until a read lands (round-2 P1:
   * a click would append the new filter's next page onto the old
   * filter's rows, and the status line would name the stale counts).
   * A failed PAGER does not set this — its view is still live, the
   * envelope shows and the retry stands. */
  const stale = ref(false)
  const projectsError = ref<AppErrorWire | null>(null)
  const projects = ref<readonly ProjectColumnEntry[]>([])
  const filters = useActivityFilters()
  let generation = 0

  // Bumping the generation kills every in-flight fetch of this
  // window, so BOTH in-flight flags drop with it — a superseded
  // pager must not leave `loadingMore` stuck true (the flights' own
  // `finally` blocks are gen-guarded and would never clear it), and
  // the mirror case for `loading` is covered the same way. Each
  // flight sets its own flag AFTER this clear, so at most one of the
  // two is true at any moment.
  function supersede(): number {
    loading.value = false
    loadingMore.value = false
    return ++generation
  }

  async function refresh(): Promise<void> {
    const gen = supersede()
    loading.value = true
    journalError.value = null
    journalFailed.value = false
    try {
      // The query moment is NOW: the date presets derive their
      // bounds from the current clock on every fetch (reading 8).
      const page = await ipc.commands.activityList(buildActivityQuery(filters, new Date()))
      if (gen !== generation) return
      rows.value = page.entries
      total.value = page.total
      stale.value = false
    } catch (caught: unknown) {
      if (gen !== generation) return
      // The FACT of the failure is recorded whatever the rejection
      // was (the body's "nothing matches" claim must not render over
      // a failed read — round-1 P2-1); only the PRESENTATION is
      // envelope-gated: `journalError` holds the §7.10 envelope or
      // null (the wiring-bug posture), the settings store's
      // loadFailed/loadError split. A failed refresh also STALES the
      // served view (the round-2 P1 note above).
      journalFailed.value = true
      journalError.value = asActivityError(caught)
      stale.value = true
    } finally {
      if (gen === generation) loading.value = false
    }
  }

  /**
   * The Load-more pager (T-427, D-376): fetches the page AFTER the
   * served rows — `offset = rows.length`, the served count (reading
   * 2; equals `offset += page size` in every reachable state) — and
   * appends it in the wire's order (reading 3). The gate is the
   * window's ONE counter (reading 1): a filter refresh superseding
   * this flight discards the answer, and this flight superseding a
   * still-running refresh does the same. The failure posture is the
   * refresh's own (reading 4): the envelope lands in the region,
   * nothing appends, and the retry clears the stale error first.
   */
  async function loadMore(): Promise<void> {
    if (loadingMore.value) return
    const gen = supersede()
    loadingMore.value = true
    journalError.value = null
    journalFailed.value = false
    try {
      const page = await ipc.commands.activityList(
        buildActivityQuery(filters, new Date(), rows.value.length),
      )
      if (gen !== generation) return
      rows.value = [...rows.value, ...page.entries]
      total.value = page.total
      stale.value = false
    } catch (caught: unknown) {
      if (gen !== generation) return
      journalFailed.value = true
      journalError.value = asActivityError(caught)
    } finally {
      if (gen === generation) loadingMore.value = false
    }
  }

  async function loadProjects(): Promise<void> {
    try {
      const list = await ipc.commands.projectsList(true)
      projectsError.value = null
      projects.value = list
    } catch (caught: unknown) {
      projectsError.value = asActivityError(caught)
    }
  }

  return {
    rows,
    total,
    loading,
    loadingMore,
    journalError,
    journalFailed,
    stale,
    projectsError,
    projects,
    refresh,
    loadMore,
    loadProjects,
  }
}
