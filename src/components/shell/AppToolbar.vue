<script setup lang="ts">
// The main-window toolbar (T-363, UI-001): brand, search, the project
// filter, the "Show hidden" toggle with its count, the selection chip
// and the bulk-assign button (hidden while nothing is selected), and
// the right cluster — "+ Add project", "+ New instruction", the
// icon-only Activity and Settings buttons, and "?" (Help). Markup and
// classes are the mock-up's (docs/prototype/index.html 67–158); the
// Activity/Settings glyphs are the ICONS markup facts app.js injects
// in the demo (app.js ~2590), inlined here as plain template SVG.
// Wired controls: "+ Add project" emits `add-project` (T-157, the
// shell owns the flow), the Activity button emits `open-activity`
// (T-213), since T-214 the "?" button emits `open-help` (the shell
// owns the window — the UI-001 entry; F1 is the §11.3 second
// entry, the same shell binding), since T-185 the "+ New
// instruction" button emits `new-instruction` (the shell owns the
// create window — the UI-012/§11.3 entry; Ctrl/Cmd+N is the §11.3
// second entry, the same shell binding), and since T-435 the
// Settings button emits `open-settings` (the shell owns T-206's
// window, D-317 — the §11.3 Ctrl/Cmd+, row is the second entry, the
// same shell binding). Since T-151 the search input
// exposes its focus (`focusSearch`, the §11.3 Ctrl/Cmd+F seam — the
// shell's shortcut layer focuses this real input). Since T-180/D-316
// the search input and the project filter are LIVE over the matrix's
// UI-state owner (T-153's, injected — never forked): typing lands in
// `searchQuery` (the grid's search slice consumes it; D-14), the
// filter select derives its value from and writes `hiddenProjectIds`
// (the demo's semantics: a chosen project shows ONLY its own column —
// the conceal set holds all the OTHERS; "All projects" writes the
// empty set; the set never calls a command and never mutates data —
// the AC), and since T-181/D-321 the Show hidden checkbox writes
// `showHidden` (the grid's hidden gate consumes it) while the count
// chip renders the serving layer's number verbatim. SINCE T-183/D-347
// the selection cluster is LIVE: the chip renders the `selectedCount`
// prop (the ui owner's set size, App.vue's derivation), and the
// "Assign to projects…" button — visible with the selection, hidden at
// 0 — emits `bulk-assign` (the shell owns the flow: useBulkAssignFlow).
import { computed, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { MatrixProject } from '../../stores/projects/types'
import { injectMatrixUi, projectToken } from '../../stores/matrix/ui'

const props = defineProps<{
  /** The tracked projects: the filter options and the columns — the
   *  served `ProjectColumn`s in the live app (the store feed since
   *  T-511), the seed demo's `Project`s in the specs. The option
   *  values are projectToken's vocabulary (the id-first law), never a
   *  bare name. */
  readonly projects: readonly MatrixProject[]
  /** The concealed instruction count (LIB-005…007) next to the toggle. */
  readonly hiddenCount: number
  /** Selected row count; the chip and the bulk button stay hidden at 0. */
  readonly selectedCount: number
}>()

// The wired controls (T-157, T-213, T-214, T-185, T-435): "+ Add
// project" emits (the shell owns the manual-add flow — the pick, the
// command, the offers), the Activity button emits `open-activity`,
// the "?" Help button emits `open-help` (the shell owns those
// windows' dialog state — the T-149 owner rule, D-302 reading 1 /
// D-306 reading 1), the Settings button emits `open-settings` (the
// same owner posture over T-206's window, D-317 — the button's wire
// is the D-317 forced-deviation follow-up), and "+ New instruction"
// emits `new-instruction` (the shell owns the create window the same
// way — T-185, D-309 reading 10). The search
// input exposes its focus for the shell's shortcut layer (T-151) and,
// since T-180/D-316, binds the owner's `searchQuery` — the filtering
// behavior landed with that card. The filter select binds the owner's
// `hiddenProjectIds` the same way; the Show hidden checkbox binds
// `showHidden` since T-181/D-321, and since T-183/D-347 the selection
// cluster is live: the chip renders the `selectedCount` prop and the
// bulk button emits `bulk-assign` (the shell flow's entry).
const emit = defineEmits<{
  'add-project': []
  'open-activity': []
  'open-settings': []
  'open-help': []
  'new-instruction': []
  'bulk-assign': []
}>()

/** The search input (the `id="search"` markup fact, by template ref). */
const searchInput = useTemplateRef<HTMLInputElement>('search-input')

/** The §11.3 Ctrl/Cmd+F seam: focus the real input (T-151). */
function focusSearch(): void {
  searchInput.value?.focus()
}

defineExpose({ focusSearch })

// The matrix's UI state (T-153's owner, injected from below — D-316):
// the search input, the filter select and the Show hidden toggle are
// its writers here.
const ui = injectMatrixUi()

/**
 * The select's derived value (the demo's two arms): "all" while the
 * conceal set is empty; otherwise the ONE visible project's identity
 * token (projectToken — the served DB-002 id in the live world, the
 * demo name otherwise; the select's own writes always leave exactly
 * one project un-concealed). A set the current options cannot name —
 * unreachable through this select, possible only through out-of-band
 * state — falls back to "all" rather than an unnamed value.
 */
const filterValue = computed(() => {
  const hidden = ui.hiddenProjectIds.value
  if (hidden.size === 0) return 'all'
  const shown = props.projects.find((project) => !hidden.has(projectToken(project)))
  return shown === undefined ? 'all' : projectToken(shown)
})

/**
 * The change writer (the demo's column rule, app.js ~167-174): a
 * chosen project shows ONLY its own column — the conceal set takes
 * all the OTHERS' identity tokens; "All projects" takes the empty
 * set. The tokens are the serving layer's own key through ui.ts's
 * `projectToken` (the id-first law: the store's DB-002 id in the live
 * world since T-511, the seed demo's name in its own); the grid reads
 * the same list, so the tokens cannot mix worlds. No command, no
 * mutation of the tracked list — a read-only conceal set (the AC).
 */
const onFilterChange = (event: Event): void => {
  const value = (event.target as HTMLSelectElement).value
  ui.hiddenProjectIds.value =
    value === 'all'
      ? new Set<string>()
      : new Set(
          props.projects.filter((project) => projectToken(project) !== value).map(projectToken),
        )
}

/**
 * The set reconciles with the served list (round-1 P3-3): the live
 * list changes under a standing filter (an add, a scan commit, a
 * restore, an archive), and the ONE writer invariant governs every
 * arm — a chosen project shows ONLY its own column, so the select's
 * derived value must always describe what the grid does. The shown
 * token is the select's own derivation (the FIRST token the set does
 * not conceal — an out-of-band multi-shown set normalizes to that
 * same first arm). None left → the honest empty set ("All", every
 * column showing); otherwise the set re-derives to every OTHER token
 * — a stale token drops (its project left the list), and a NEWCOMER
 * joins the concealed (the chosen project still shows alone; the
 * select stays truthful — the growth arm the static seed list could
 * never reach, live since T-511 and pinned). One wholesale
 * replacement, written only on a real change; a read-only hygiene
 * write, never a command (the AC). (The prototype's captured
 * `projectNames` never re-reads its options — there is no demo
 * oracle for a list change; the invariant above is the writer's own
 * rule, not a port.)
 */
watch(
  () => props.projects,
  (served) => {
    const hidden = ui.hiddenProjectIds.value
    if (hidden.size === 0) return
    const tokens = served.map(projectToken)
    const shown = tokens.find((token) => !hidden.has(token))
    const next =
      shown === undefined ? new Set<string>() : new Set(tokens.filter((t) => t !== shown))
    if (next.size !== hidden.size || [...next].some((token) => !hidden.has(token))) {
      ui.hiddenProjectIds.value = next
    }
  },
)

const { t, n } = useI18n()

/**
 * The count's words, composed once (round-1 P3-1): the plural form
 * with the locale-formatted count, riding both the chip's title and
 * the visually-hidden text below — the chip renders the same
 * locale-formatted number (`n`), so the two cannot disagree at 4+
 * digits.
 */
const hiddenCountText = computed(() =>
  t('shell.toolbar.hiddenCountTitle', { count: n(props.hiddenCount) }, props.hiddenCount),
)
</script>

<template>
  <header class="toolbar">
    <div class="brand">
      <span class="brand-mark" aria-hidden="true"></span>
      {{ t('app.title') }}
    </div>

    <label class="visually-hidden" for="search">{{ t('shell.toolbar.searchLabel') }}</label>
    <!-- D-14's input (live since T-180/D-316): typing lands in the
         owner's `searchQuery` — the grid's slice consumes it; the
         Ctrl/Cmd+F seam (T-151) focuses this same input. -->
    <input
      id="search"
      ref="search-input"
      v-model="ui.searchQuery.value"
      class="search"
      type="search"
      :placeholder="t('shell.toolbar.searchPlaceholder')"
      :title="t('shell.toolbar.searchTitle')"
      autocomplete="off"
    />

    <label class="visually-hidden" for="proj-filter">{{ t('shell.toolbar.filterLabel') }}</label>
    <!-- The project filter (D-14, live since T-180/D-316): the value
         derives from the owner's conceal set, the change writes it —
         read-only over the data (the AC). -->
    <select id="proj-filter" class="filter" :value="filterValue" @change="onFilterChange">
      <option value="all">{{ t('shell.toolbar.filterAll') }}</option>
      <option
        v-for="project in projects"
        :key="projectToken(project)"
        :value="projectToken(project)"
      >
        {{ project.name }}
      </option>
    </select>

    <!-- The "Show hidden" toggle (D-14/LIB-005…007, live since
         T-181/D-321): checking lands in the owner's `showHidden` — the
         grid's hidden gate consumes it — unchecking conceals again.
         The chip is the serving layer's number (the `hiddenCount`
         prop — the seed fabricates it in the demo world; the live app
         receives the library store's served `hidden_count` — the
         command answer's count, D-321's no-recount reading is the
         store's posture — and App.vue feeds the prop): the total at
         all times, shown while the rows it counts are concealed too.
         The number renders through the locale's format (the same
         `n()` the words use) and the words pluralize for the reader
         (the MAIN-026 shape), carrying the count to screen readers;
         the bare number goes aria-hidden (the badge posture). -->
    <label class="toggle">
      <input id="show-hidden" v-model="ui.showHidden.value" type="checkbox" />
      {{ t('shell.toolbar.showHidden') }}
      <span class="toggle-count" aria-hidden="true" :title="hiddenCountText">
        {{ n(hiddenCount) }}
      </span>
      <span class="visually-hidden">{{ hiddenCountText }}</span>
    </label>

    <span class="spacer"></span>

    <span class="selected-chip" :hidden="selectedCount === 0">
      {{ t('shell.toolbar.selectedChip', { count: n(selectedCount) }, selectedCount) }}
    </span>

    <!-- Bulk assignment (§7.4 UI bulk operations, UI-010): appears with
         a row selection (the `selectedCount` prop — the ui owner's set
         size), hidden at 0. SINCE T-183/D-347 the click emits
         `bulk-assign` — the shell owns the flow (useBulkAssignFlow;
         behind the served seam, D-347 reading 4). The id is the
         reference markup fact — #bulk-assign-btn[hidden]
         (src/components/matrix/matrix-bulk.css)
         overrides .btn's display, so `hidden` really hides the button. -->
    <button
      id="bulk-assign-btn"
      type="button"
      class="btn btn-ghost"
      :hidden="selectedCount === 0"
      @click="emit('bulk-assign')"
    >
      {{ t('shell.toolbar.bulkAssign') }}
    </button>

    <!-- Activity (§7.7 UI row) and Settings (DEF-001…004): icon ghost
         buttons in the right cluster, per the spec toolbar sketch.
         Icon-only keeps the cluster inside the UI-001 minimum width of
         960px. Both Settings entries land in the shell's window owner:
         this button (its wire is T-435 — the D-317 forced-deviation
         follow-up) and the §11.3 Ctrl/Cmd + , row; the window went
         live with T-206 (D-317). -->
    <button
      type="button"
      class="btn btn-ghost btn-icon"
      :title="t('shell.toolbar.activityTitle')"
      :aria-label="t('shell.toolbar.activityLabel')"
      @click="emit('open-activity')"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67z"
        />
      </svg>
    </button>

    <button
      type="button"
      class="btn btn-ghost btn-icon"
      :title="t('shell.toolbar.settingsTitle')"
      :aria-label="t('shell.toolbar.settingsLabel')"
      @click="emit('open-settings')"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.488.488 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.484.484 0 0 0-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z"
        />
      </svg>
    </button>
    <!-- "+ Add project" (PRJ-001, T-157): the shell runs the flow —
         the system folder picker, the add command, the offers. The
         title names the §11.3 shortcut (Ctrl/Cmd+Shift+N), whose
         window-level wiring is the shell's too. -->
    <button
      type="button"
      class="btn btn-ghost"
      :title="t('shell.toolbar.addProjectTitle')"
      @click="emit('add-project')"
    >
      {{ t('shell.toolbar.addProject') }}
    </button>
    <!-- "+ New instruction" (LIB-002's create dialog, T-185): the
         shell owns the window — the §11.3 Ctrl/Cmd+N row is the
         second entry, the same shell binding (the title names it). -->
    <button
      type="button"
      class="btn btn-ghost"
      :title="t('shell.toolbar.newInstructionTitle')"
      @click="emit('new-instruction')"
    >
      {{ t('shell.toolbar.newInstruction') }}
    </button>

    <!-- Help (HLP-001, T-214): ghost button, the last toolbar button
         per the §11.1 sketch (…[Activity] [Settings] [?]); the other
         entry point is F1 (§11.3) — both bind to the shell's window
         owner in App.vue -->
    <!-- The accessible name contains the visible "?" (WCAG 2.5.3
         label-in-name; axe's label-content-name-mismatch): a
         speech-input user can say either word. -->
    <button
      type="button"
      class="btn btn-ghost"
      :title="t('shell.toolbar.helpTitle')"
      :aria-label="t('shell.toolbar.helpLabel')"
      @click="emit('open-help')"
    >
      {{ t('shell.toolbar.help') }}
    </button>
  </header>
</template>
