<script lang="ts">
// The dialog's contract types (T-149): the window is self-contained
// (the void payload — it fetches its own page, options and limits,
// D-302 reading 2) and closes with the canonical 'close'.
export type ActivityDialogResult = 'close'
</script>

<script setup lang="ts">
// The Activity window (T-213, LOG-001…006, §7.7 UI row): the
// mock-up's #activity-dialog (docs/prototype/index.html 3716–3791)
// on the T-149 dialog contract — BaseModal (size lg) driven by the
// owner's Dialog object. The four filters are LIVE: the date presets
// (All time / Last 7 days / Today), the project, the type group and
// the result each re-run the `activity_list` query through
// useActivityWindow's generation gate; the model lives at module
// scope, so the filters survive reopening (D-302 reading 9).
//
// Rows render in the wire's answer order (newest first — the
// response DTO's own guarantee; no client re-sort, reading 7) with
// their type-group chip, the display label (the T-249 mapper's
// descriptor through activityRowLabel — the bulk entries render
// their LOG-001 change count, and a row whose entity resolves
// against the name snapshot renders the entity's name — T-428,
// D-383), the failure-code chip and the ok/skipped/error result
// chip. A file-operation path renders under
// the project name (LOG-004) — except on exclusion-removed rows,
// whose label already carries the path. The limits hint interpolates
// the settings store's settled log limits (LOG-006); the store
// fabricates no defaults, so a failed load leaves the hint out.
// When the filters match more than the one page serves, the window
// says so instead of pretending (reading 7), and the Load-more
// button under the notice fetches the next page — appended in the
// wire's order under the same generation gate (T-427, D-376).
import { computed, onMounted, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '../ui/BaseModal.vue'
import { toResult, type Dialog } from '../ui/useDialog'
import { formatDateTime } from '../../date'
import { useSettingsStore } from '../../stores/settings/store'
import type { CatalogKey } from '../../i18n'
import type { ActivityEntry } from '../../bindings'
import {
  ACTION_GROUPS,
  activityRowLabel,
  parseDetails,
  type ActivityGroup,
  type ActivityResult,
} from './activity-catalog'
import {
  useActivityFilters,
  useActivityWindow,
  ACTIVITY_PAGE_LIMIT,
  type ActivityDatePreset,
} from './useActivityWindow'
import { EXCLUSION_REMOVED_KEY } from './entry-label'
import { libraryNameMaps, projectNameMap, type EntityNames } from './entity-name'
import { useLibraryStore } from '../../stores/library/store'
import { fireAndForget } from '../../lib/fire-and-forget'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: Dialog<void, ActivityDialogResult>
}>()

const { t, n } = useI18n()

const titleId = useId()
const dateFilterId = useId()
const projectFilterId = useId()
const typeFilterId = useId()
const resultFilterId = useId()

// The shared filter model (module scope — the reopen survival) and
// this mount's fetch state. The destructured refs are the template's
// v-model targets (top-level refs unwrap in the template).
const { datePreset, projectId, group, result } = useActivityFilters()
const {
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
} = useActivityWindow()
const settings = useSettingsStore()

/** The date presets, in the filter's option order (the §7.7 UI row).
 * The value is the typed union, not a string — a typo'd preset value
 * cannot compile (round-1 P3-7). */
const datePresets: readonly {
  readonly value: ActivityDatePreset
  readonly key: CatalogKey
}[] = [
  { value: 'all', key: 'activity.dateAll' },
  { value: '7d', key: 'activity.date7d' },
  { value: 'today', key: 'activity.dateToday' },
]

/** The type groups, in the filter's option order (the demo's
 * ACT_TYPES keys; the §7.7 UI row's five). */
const groups: readonly ActivityGroup[] = ['projects', 'library', 'assignments', 'sync', 'backups']

/** The closed result vocabulary (the chips and the filter options). */
const results: readonly ActivityResult[] = ['ok', 'skipped', 'error']

const resultKey = {
  ok: 'activity.result.ok',
  skipped: 'activity.result.skipped',
  error: 'activity.result.error',
} satisfies Record<ActivityResult, CatalogKey>

/** The row's result mapped onto the closed vocabulary; an outcome
 * outside it (no current producer) renders no chip — the display
 * degrades instead of guessing. */
const resultOf = (outcome: string): ActivityResult | null =>
  (results as readonly string[]).includes(outcome) ? (outcome as ActivityResult) : null

/** The filter's project options: the ACTIVE tracked projects (the
 * toolbar filter's tracked-set reading), PLUS the currently selected
 * id when it is no longer active (a filter set before the project
 * was archived keeps its option and its name from the ALL-states
 * table — the select and the query never disagree, round-1 P3-11). */
const projectOptions = computed(() => {
  const active = projects.value.filter((project) => project.state === 'active')
  const selected = projectId.value
  if (selected !== 'all' && !active.some((project) => project.id === selected)) {
    const named = projects.value.find((project) => project.id === selected)
    if (named !== undefined) return [...active, named]
  }
  return active
})

/** The name table spans ALL states: an archived project's journal
 * rows still name it (D-302 reading 6). */
const projectNameOf = (id: string): string | null =>
  projects.value.find((project) => project.id === id)?.name ?? null

// The entity-name snapshot (T-428, D-383 readings 1 and 5): the
// library store's CURRENT rows (titles and variant names by id — the
// store is never loaded for names' sake; an empty store is the
// honest degradation to the plain labels) and the window's OWN
// all-states projects list (the name table above — one source for
// the object cells and the labels, so they cannot disagree about an
// archived project). Reactive: a store that loads while the window
// is open re-resolves on the next render.
const library = useLibraryStore()
const entityNames = computed<EntityNames>(() => ({
  ...libraryNameMaps(library.rows),
  projects: projectNameMap(projects.value),
}))

/** The row's group chip; an action outside the vocabulary renders
 * no chip (the label degrades separately). */
const groupOf = (action: string): ActivityGroup | null =>
  (ACTION_GROUPS as Record<string, ActivityGroup | undefined>)[action] ?? null

/** The type-group chip's and filter option's wording key. */
const groupKey = {
  projects: 'activity.type.projects',
  library: 'activity.type.library',
  assignments: 'activity.type.assignments',
  sync: 'activity.type.sync',
  backups: 'activity.type.backups',
} satisfies Record<ActivityGroup, CatalogKey>

/** The result chip's tint class per result. */
const resultClass: Record<ActivityResult, string> = {
  ok: 'act-res--ok',
  skipped: 'act-res--skipped',
  error: 'act-res--error',
}

/** One row's display facts, derived once per page (not per
 * re-render): the label (the mapper's descriptor through
 * activityRowLabel), the code chip, the path line (skipped on
 * exclusion rows — their label already carries the path), the group
 * chip, the localized time and the project name. */
const rowViews = computed(() =>
  rows.value.map((entry: ActivityEntry) => {
    const label = activityRowLabel(entry, entityNames.value)
    const details = parseDetails(entry.details)
    return {
      entry,
      when: formatDateTime(entry.ts),
      label,
      code: details.code,
      path: label.key === EXCLUSION_REMOVED_KEY ? null : details.path,
      group: groupOf(entry.action),
      result: resultOf(entry.result),
      project: entry.project_id != null ? projectNameOf(entry.project_id) : null,
    }
  }),
)

/** The filters match more than the page serves — the window says so
 * instead of pretending (D-302 reading 7), and the same fact carries
 * the Load-more button (D-376 reading 4): hidden once `total` fits
 * the served rows, resting (the announced state, T-507/D-447) while
 * the pager fetch is in flight. */
const truncated = computed(() => paged.value && total.value > rows.value.length)

/** The pager's domain: the settled filters match more than ONE page
 * serves, AND the served view is live (a failed refresh leaves the
 * previous fetch's rows and total in place — the round-2 P1 note in
 * useActivityWindow — whose counts would make the status line lie
 * for a filter the user no longer holds). The notice stays mounted
 * across the whole paged session on this fact (round-1 P2:
 * unmounting the polite region on the final install would announce
 * nothing — the region's TEXT must update instead, switching to the
 * all-shown sentence), and every non-paged world — small journals,
 * exact fits, failed reads — renders no status line at all. */
const paged = computed(() => !loading.value && !stale.value && total.value > ACTIVITY_PAGE_LIMIT)

/** Any failed read's envelope — the journal read wins (the core). */
const regionError = computed(() => journalError.value ?? projectsError.value)

// Every filter change re-runs the query (the generation gate makes
// the in-flight answer install nothing); the mount fetch runs once.
watch([datePreset, projectId, group, result], () => {
  fireAndForget(refresh())
})

onMounted(() => {
  fireAndForget(refresh())
  fireAndForget(loadProjects())
  fireAndForget(settings.load())
})

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => props.dialog.hide(toResult<ActivityDialogResult>(raw))
</script>

<template>
  <BaseModal
    :open="props.dialog.open"
    size="lg"
    :labelled-by="titleId"
    :error="regionError"
    @close="onClose"
  >
    <form method="dialog">
      <h2 :id="titleId">{{ t('activity.title') }}</h2>
      <p class="modal-text act-subtitle">{{ t('activity.subtitle') }}</p>

      <div class="act-filters">
        <label class="visually-hidden" :for="dateFilterId">
          {{ t('activity.filterDateLabel') }}
        </label>
        <select :id="dateFilterId" v-model="datePreset">
          <option v-for="preset in datePresets" :key="preset.value" :value="preset.value">
            {{ t(preset.key) }}
          </option>
        </select>

        <label class="visually-hidden" :for="projectFilterId">
          {{ t('activity.filterProjectLabel') }}
        </label>
        <select :id="projectFilterId" v-model="projectId">
          <option value="all">{{ t('activity.projectAll') }}</option>
          <option v-for="project in projectOptions" :key="project.id" :value="project.id">
            {{ project.name }}
          </option>
        </select>

        <label class="visually-hidden" :for="typeFilterId">
          {{ t('activity.filterTypeLabel') }}
        </label>
        <select :id="typeFilterId" v-model="group">
          <option value="all">{{ t('activity.typeAll') }}</option>
          <option v-for="candidate in groups" :key="candidate" :value="candidate">
            {{ t(groupKey[candidate]) }}
          </option>
        </select>

        <label class="visually-hidden" :for="resultFilterId">
          {{ t('activity.filterResultLabel') }}
        </label>
        <select :id="resultFilterId" v-model="result">
          <option value="all">{{ t('activity.resultAll') }}</option>
          <option v-for="candidate in results" :key="candidate" :value="candidate">
            {{ t(resultKey[candidate]) }}
          </option>
        </select>
      </div>

      <!-- LOG-006's limits hint, from the settings store's settled
           values (no fabricated defaults: a failed load leaves the
           hint out and the error region carries the envelope). -->
      <p v-if="settings.values !== null" class="ps-hint act-limits">
        {{
          t('activity.limits', {
            entries: n(settings.values.log.maxEntries),
            days: n(settings.values.log.maxDays),
          })
        }}
      </p>

      <div class="act-body">
        <table class="hist-table act-table">
          <caption class="visually-hidden">
            {{
              t('activity.tableCaption')
            }}
          </caption>
          <thead>
            <tr>
              <th scope="col" class="act-col-when">{{ t('activity.colTime') }}</th>
              <th scope="col">{{ t('activity.colAction') }}</th>
              <th scope="col">{{ t('activity.colObject') }}</th>
              <th scope="col" class="act-col-res">{{ t('activity.colResult') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rowViews" :key="row.entry.id">
              <td class="hist-when">{{ row.when }}</td>
              <td class="act-action">
                <span v-if="row.group !== null" class="chip act-type">
                  {{ t(groupKey[row.group]) }} </span>{{ t(row.label.key, row.label.params) }}
                <span v-if="row.code !== null" class="chip act-code">{{ row.code }}</span>
              </td>
              <td class="act-object">
                {{ row.project ?? '—' }}
                <code v-if="row.path !== null" class="act-path">{{ row.path }}</code>
              </td>
              <td class="hist-op-cell">
                <span
                  v-if="row.result !== null"
                  class="chip hist-op act-res"
                  :class="resultClass[row.result]"
                >
                  {{ t(resultKey[row.result]) }}
                </span>
              </td>
            </tr>
          </tbody>
        </table>
        <!-- The body's three states never overlap: while loading the
             window claims nothing; over a FAILED read (whatever the
             rejection was — the fact, not its presentability,
             round-1 P2-1) the "nothing matches" sentence stays
             hidden too; a truncation notice names the served page
             when the filters match more (D-302 reading 7). -->
        <p class="hist-empty" :hidden="loading || journalFailed || rowViews.length > 0">
          {{ t('activity.empty') }}
        </p>
        <p class="ps-hint act-state" aria-live="polite" :hidden="!loading">
          {{ t('activity.loading') }}
        </p>
        <!-- The status line of the paged session (T-427, D-376
             reading 4, round-1 P2): mounted for the whole paged
             domain so the polite live region's TEXT updates on every
             install — including the terminal one, which switches it
             to the all-shown sentence instead of removing the
             region. -->
        <p v-if="paged" class="ps-hint act-truncated" aria-live="polite">
          {{
            truncated
              ? t('activity.truncated', { shown: n(rowViews.length), total: n(total) })
              : t('activity.allShown', { total: n(total) })
          }}
        </p>
        <!-- The pager (T-427, D-376 reading 4): under the notice, the
             same truncation fact; `type="button"` on purpose — a
             submit-style button inside the dialog's method="dialog"
             form would CLOSE the window. The in-flight rest is the
             announced state (T-507/D-447): the store's own
             `loadingMore` guard blocks the second activation, the
             button keeps focusability. -->
        <button
          v-if="truncated"
          type="button"
          class="btn btn-ghost act-more"
          :class="{ 'btn-resting': loadingMore }"
          :aria-disabled="loadingMore || undefined"
          @click="loadMore"
        >
          {{ t('activity.loadMore') }}
        </button>
      </div>

      <div class="modal-actions">
        <button value="close" class="btn btn-ghost">{{ t('activity.close') }}</button>
      </div>
    </form>
  </BaseModal>
</template>
