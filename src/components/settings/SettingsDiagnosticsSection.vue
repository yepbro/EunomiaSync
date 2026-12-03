<script setup lang="ts">
// The Settings window's "Diagnostics" section (T-210, DB-017, §6.3,
// LOG-005, SEC-008): the mock-up names no diagnostics surface — the
// card proposes the Diagnostics tab in Settings, read as the window's
// SIXTH section, last in the body (D-333 reading 1: the landed five
// sections' DOM order and spec-file indexes stay untouched; the
// §7.10 System row owns db_verify, so the System surface is the
// read-only tail beside the §6.5 editable groups).
//
// THE SECTION IS READ-ONLY AND JOINS NO DRAFT (D-333 reading 7): the
// diagnostics surface writes nothing (DB-017 — "no automatic data
// repair"; the §6.5 map gains no key), so it joins neither the six
// drafts nor the window's serialized ask. The window's diff is this
// component's one import + one template line.
//
// Three arms, each over the REAL IPC through the facade:
// - THE INVARIANT CHECK (DB-017, §6.3 "on demand in the diagnostics
//   section"): a button — never an on-open auto-run (reading 2: a
//   sweep at every Settings opening spends the database on facts the
//   user did not ask for). One send in flight (the T-173 latch); a
//   fresh run clears the stale refusal (the D-317 posture). Three
//   body states that never overlap: before the first run an IDLE
//   line (no claim — the check has not run); a completed run with
//   zero violations the honest healthy line; violations render with
//   their typed facts through violation-catalog.ts (the §6.3 rule
//   label, the entity kind, the row's own id — identifiers and
//   counts only, SEC-008 — and the detail sentence per kind). A
//   violation's PROJECT id resolves through the entity-name resolver
//   when the projects store carries it — the scoped project line and
//   the project-typed entity id — across BOTH states (T-470/D-422:
//   the store's archived rows join the active by-id in the snapshot,
//   the section's own mount read loads them) and degrades to the raw
//   id only for an id neither list carries (T-428, D-383 readings
//   5–6).
// - THE DIAGNOSTIC RECORDS (LOG-005's diagnostic half): one page of
//   activity_list with include_diagnostic: true — the wire's
//   explicit opt-in, diagnostic entries NEVER travel without it
//   (bindings.ts:1639-1645) — no other filters, offset 0; the render
//   keeps only visibility === 'diagnostic' rows (reading 4: the
//   boolean admits user rows too, and the section shows LOG-005's
//   diagnostic half, not the Activity window's data again). The
//   labels compose with the activity family's idioms (the T-249
//   mapper consumed through activityRowLabel, D-302); the compound
//   entity id ("DB-0NN/..." — the journal's rule-and-row carrier,
//   D-230 reading 5) renders as the row's own line. The wire's total
//   counts the whole opt-in page (user entries included), so the
//   truncation honesty keys on the PAGE FILL, not on total
//   (reading 4): a filled page means the journal continues past it
//   and the notice says so without naming a count the section never
//   saw. The records load at mount and re-read after each completed
//   run (new error.reported entries may have landed), every fetch
//   generation-gated — a superseded answer installs nothing (the
//   T-154 rule, local to this section).
// - THE LOGS FOLDER (SEC-008): app_open_data_folder — the ONE opener
//   the frontend has, opening the DATA ROOT from Rust (the opener
//   plugin never crosses to the webview, SEC-001; the log files live
//   in its logs/ subfolder, lib.rs:850, logging.rs:5-6), and the
//   copy says so. Never confirmed (a read-like convenience, the
//   RecoveryScreen posture). The SEC-008 reminder is the PERSISTENT
//   hint beside the opener — visible at the moment of opening by
//   construction (reading 5), carrying both halves of the spec
//   sentence: the logs contain file paths; instruction text and file
//   content never go into them.
//
// THE SECTION'S OWN ERROR REGION (reading 6): the window's BaseModal
// region stays the save family's; the section's three asks render
// their §7.10 envelopes here through AppErrorAlert with their own
// context keys. Envelope-gated (asAppErrorWire): a rejection that is
// not the envelope is a wiring bug and marks nothing; the opener's
// guard may REPLACE a rendered refusal but never erase one with an
// off-contract rejection (the T-219 round-2 posture). All
// user-visible strings come from the i18n catalog (UI-020); this
// section's copy lives in src/locales/en/settings.json. The result
// chips reuse the activity family's one closed-vocabulary rendering
// (act-res, the global activity.css) — one vocabulary, one look.
import { computed, onMounted, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { asAppErrorWire, ipc, type AppErrorWire } from '../../ipc'
import type { ActivityEntryWire, DbVerifyViolationWire } from '../../ipc/contract'
import type { CatalogKey } from '../../i18n'
import { formatDateTime } from '../../date'
import { ACTIVITY_PAGE_LIMIT } from '../activity/useActivityWindow'
import { activityRowLabel, type ActivityResult } from '../activity/activity-catalog'
import {
  entityName,
  libraryNameMaps,
  projectNameMap,
  type EntityNames,
} from '../activity/entity-name'
import { useLibraryStore } from '../../stores/library/store'
import { useProjectsStore } from '../../stores/projects/store'
import AppErrorAlert from '../AppErrorAlert.vue'
import { fireAndForget } from '../../lib/fire-and-forget'
import {
  entityLabelKey,
  invariantLabelKey,
  violationFact,
  type ViolationFact,
} from './violation-catalog'

const { t, n } = useI18n()

const titleId = useId()

// --- The invariant check (§6.3 on demand, DB-017) -------------------------

/** The settled answer of the latest completed run; empty until one ran. */
const violations = ref<readonly DbVerifyViolationWire[]>([])
/** A completed run exists — the idle/ran split (the idle line makes
 * no claim; only a settled run may claim "no violations"). */
const ran = ref(false)
/** One send in flight (the latch: the button rests while a run is out). */
const verifying = ref(false)
/** The refused run's §7.10 envelope, when the contract held. */
const checkError = ref<AppErrorWire | null>(null)

/**
 * The §6.3 on-demand run: the latch refuses re-entry, a fresh ask
 * clears the stale refusal (the D-317 posture), and the settled
 * answer replaces the previous run's — the section shows the LAST
 * run's verdict, not an accumulation (each run re-finds and
 * re-journals the same violations anyway, D-230 reading 8).
 */
async function runCheck(): Promise<void> {
  if (verifying.value) return
  verifying.value = true
  checkError.value = null
  try {
    violations.value = await ipc.commands.dbVerify()
    ran.value = true
    // New error.reported entries may have landed; the records re-read
    // keeps the two facts of one section consistent (reading 2).
    fireAndForget(loadRecords())
  } catch (caught: unknown) {
    checkError.value = asAppErrorWire(caught)
  } finally {
    verifying.value = false
  }
}

/**
 * The check's verdict hides while a refusal stands (the round-1 P3-5
 * fix): the refusal is the newest fact, and a stale "no violations"
 * or an old rows list beside it would read as THIS run's answer —
 * the same misreading the D-317 fresh-ask clear exists to prevent.
 * The next completed run re-establishes the verdict.
 */
const verdictHidden = computed(() => checkError.value !== null)

// --- The violations' display facts (the typed catalog) --------------------

// The violations' project-name snapshot (T-428, D-383 reading 5; the
// all-states widening T-470/D-422): the projects store's BOTH lists —
// the by-id ACTIVE columns (warm from the shell's startup probe) and
// the archived rows (D-396's include_archived read, loaded by the
// section's own mount trigger below — the store's archived list has
// no startup warmer). Archived first, active last: the states are
// disjoint, and the one reachable overlap (a mid-restore render,
// store.ts's reload-then-filter order) makes the fresher ACTIVE fact
// the winner. An id neither list carries — the deleted-entity id —
// stays the only raw-id degradation (D-422 reading 3).
const projectsStore = useProjectsStore()
const library = useLibraryStore()
const violationNames = computed<EntityNames>(() => ({
  // The library half rides the ONE snapshot builder (T-471: the
  // instruction/variant/heading ids resolve their names — D-383
  // reading 6's recorded follow-up lands here); the projects half
  // spans the store's BOTH lists (archived first, active last —
  // D-422 reading 2).
  ...libraryNameMaps(library.rows),
  projects: projectNameMap([...projectsStore.archived, ...projectsStore.byId.values()]),
}))

/** One row's display facts, derived once per answer (not per
 * re-render): the rule label key (or null — the raw id renders), the
 * entity kind key (or null — the raw kind renders), the resolved
 * entity name (T-471: the four kinds route through the shared
 * snapshot — instruction/variant/heading from the library's tree,
 * project from the store's both lists, T-470/D-422; D-383 reading 6's
 * project-only scope is superseded), or null — the raw id renders;
 * and the detail's sentence (or null — the fact line renders
 * nothing). */
const violationViews = computed(() =>
  violations.value.map((violation) => {
    const fact: ViolationFact | null = violationFact(violation)
    return {
      violation,
      ruleKey: invariantLabelKey(violation.invariant),
      entityKey: entityLabelKey(violation.entity_type),
      entityName: entityName(violationNames.value, violation.entity_type, violation.entity_id),
      projectName:
        violation.project_id !== null
          ? entityName(violationNames.value, 'project', violation.project_id)
          : null,
      fact,
    }
  }),
)

// --- The diagnostic records (LOG-005) --------------------------------------

/** The newest diagnostic rows the latest page carried (the wire's
 * answer order — no client re-sort, the D-302 posture). */
const records = ref<readonly ActivityEntryWire[]>([])
/** The records read in flight (the loading claim lives until settled). */
const recordsLoading = ref(true)
/** The records read FAILED — set whatever the rejection was: the
 * body's "no records" claim never renders over a failed read (the
 * ActivityDialog posture). */
const recordsFailed = ref(false)
/** The failed read's §7.10 envelope, when the contract held. */
const recordsError = ref<AppErrorWire | null>(null)
/** The latest read's page carried the wire maximum — the journal
 * continues past it and the diagnostic subset may too (reading 4's
 * honest truncation trigger; the wire's own total counts the whole
 * opt-in page, a count this section never renders). */
const pageFilled = ref(false)
/** The fetch generation: a superseded answer installs nothing. */
let recordsGeneration = 0

/**
 * The section's one-page query: the explicit diagnostic opt-in, no
 * other filters, the wire page maximum at offset 0 (reading 4).
 */
async function loadRecords(): Promise<void> {
  const generation = ++recordsGeneration
  recordsLoading.value = true
  recordsFailed.value = false
  recordsError.value = null
  try {
    const page = await ipc.commands.activityList({
      from_ts: null,
      to_ts: null,
      project_id: null,
      actions: null,
      result: null,
      include_diagnostic: true,
      limit: ACTIVITY_PAGE_LIMIT,
      offset: 0,
    })
    if (generation !== recordsGeneration) return
    pageFilled.value = page.entries.length >= ACTIVITY_PAGE_LIMIT
    records.value = page.entries.filter((entry) => entry.visibility === 'diagnostic')
  } catch (caught: unknown) {
    if (generation !== recordsGeneration) return
    recordsFailed.value = true
    recordsError.value = asAppErrorWire(caught)
  } finally {
    if (generation === recordsGeneration) recordsLoading.value = false
  }
}

onMounted(() => {
  fireAndForget(loadRecords())
  // The archived half of the names snapshot (T-470/D-422 reading 1):
  // the store's archived list has no startup warmer (D-396's
  // one-fetch-per-opening posture), so the section's own mount read
  // serves it — an archived project's DB-014/DB-015 violation would
  // otherwise degrade to the raw id in the common path. The read
  // never rejects (the store settles every path internally); a
  // refusal keeps the last good list and the raw-id degradation
  // stands, honestly.
  fireAndForget(projectsStore.loadArchived())
})

/** The closed result vocabulary and its chip keys (the activity
 * window's posture): an outcome outside it renders no chip. */
const RESULT_KEYS = {
  ok: 'activity.result.ok',
  skipped: 'activity.result.skipped',
  error: 'activity.result.error',
} as const satisfies Record<ActivityResult, CatalogKey>

const resultOf = (outcome: string): ActivityResult | null =>
  outcome === 'ok' || outcome === 'skipped' || outcome === 'error'
    ? (outcome as ActivityResult)
    : null

/** One record row's display facts (the ActivityDialog rowViews
 * posture): the label through the mapper, the localized time, the
 * compound entity id line, the result chip. */
const recordViews = computed(() =>
  records.value.map((entry) => {
    // The names snapshot is the violations display's own (T-469: the
    // same violationNames source — no second names machine): a record
    // whose entity resolves labels itself with the name, an
    // unresolvable one keeps the plain form (the raw id line beside —
    // the row's two-part display, D-302).
    const label = activityRowLabel(entry, violationNames.value)
    return {
      entry,
      when: formatDateTime(entry.ts),
      label,
      result: resultOf(entry.result),
    }
  }),
)

/** The result chip's tint per outcome — the activity window's own
 * table (one closed vocabulary, one look per outcome; the round-1
 * P3-4 fix: the diagnostics rows are not all errors forever). */
const resultClass: Record<ActivityResult, string> = {
  ok: 'act-res--ok',
  skipped: 'act-res--skipped',
  error: 'act-res--error',
}

// --- The logs folder (SEC-008) ---------------------------------------------

/** The refused opener's §7.10 envelope, when the contract held. A
 * valid envelope REPLACES the region's content; an off-contract
 * rejection changes nothing and may not erase a rendered refusal
 * (the T-219 round-2 posture). */
const openerError = ref<AppErrorWire | null>(null)

/**
 * app_open_data_folder (§7.10): the ONE opener the frontend has —
 * it opens the DATA ROOT whose logs/ subfolder holds the files
 * (SEC-001: the opener plugin is Rust-only). Never confirmed, never
 * latched (the RecoveryScreen posture); the refusal lands in the
 * section's region. A RESOLVED open clears a stale refusal (the
 * round-1 P3-6 fix: the successful open is the newer fact) — while
 * the catch keeps the replace-not-erase guard (an off-contract
 * rejection never erases a rendered refusal, the T-219 round-2
 * posture).
 */
function openLogsFolder(): void {
  ipc.commands
    .appOpenDataFolder()
    .then(() => {
      openerError.value = null
    })
    .catch((caught: unknown) => {
      const wire = asAppErrorWire(caught)
      if (wire !== null) openerError.value = wire
    })
}
</script>

<template>
  <section class="ps-section" :aria-labelledby="titleId">
    <h3 :id="titleId" class="ps-section-title">{{ t('settings.diagnosticsTitle') }}</h3>

    <!-- The section's own error region (reading 6): the window's
         BaseModal region stays the save family's. -->
    <div
      v-if="checkError !== null || recordsError !== null || openerError !== null"
      class="diag-region"
    >
      <AppErrorAlert
        v-if="checkError !== null"
        :error="checkError"
        context-key="settings.error.diagnosticsCheckContext"
      />
      <AppErrorAlert
        v-if="recordsError !== null"
        :error="recordsError"
        context-key="settings.error.diagnosticsRecordsContext"
      />
      <AppErrorAlert
        v-if="openerError !== null"
        :error="openerError"
        context-key="settings.error.diagnosticsOpenerContext"
      />
    </div>

    <!-- The invariant check: the button, the DB-017 sentence, the
         three body states (idle / healthy / violations) that never
         overlap. -->
    <div class="ps-field">
      <div class="set-buttons">
        <!-- The D-437 idiom (T-507/D-447): the run's latch rests the
             button announced (`aria-disabled` + the dim class), never
             a native disable — the control keeps focusability through
             the send, `runCheck`'s own guard blocks the action. -->
        <button
          type="button"
          class="btn btn-ghost"
          :class="{ 'btn-resting': verifying }"
          :aria-disabled="verifying || undefined"
          @click="runCheck"
        >
          {{ t('settings.diagnosticsRun') }}
        </button>
      </div>
      <p class="ps-hint">{{ t('settings.diagnosticsRunHint') }}</p>

      <!-- The check's verdict region: a PERSISTENT polite live
           region (the round-1 P3-9 fix — the healthy verdict alone
           was announced; the violations outcome changed silently).
           The verdict lines hide while a refusal stands (the P3-5
           fix: the refusal is the newest fact). -->
      <div class="diag-body" aria-live="polite">
        <p v-if="!ran" class="ps-hint diag-state">{{ t('settings.diagnosticsIdle') }}</p>
        <template v-else-if="!verdictHidden">
          <!-- No nested live region (the round-2 P3-1 fix): the
               parent diag-body region announces the verdict; a
               role="status" inside it would re-announce
               unpredictably (the AppErrorAlert convention). -->
          <p v-if="violationViews.length === 0" class="ps-hint diag-state diag-healthy">
            {{ t('settings.diagnosticsHealthy') }}
          </p>
          <ul v-else class="diag-violations">
            <li
              v-for="row in violationViews"
              :key="`${row.violation.invariant}/${row.violation.entity_id}`"
              class="diag-violation"
            >
              <p class="diag-violation-rule">
                <span class="chip diag-rule">{{ row.violation.invariant }}</span>
                <span v-if="row.ruleKey !== null">{{ t(row.ruleKey) }}</span>
                <span class="diag-violation-entity">
                  {{ row.entityKey !== null ? t(row.entityKey) : row.violation.entity_type }}
                  <!-- The resolved name renders as plain text (it is
                       not an identifier); the raw id keeps the code
                       face (T-428, D-383 reading 6). -->
                  <template v-if="row.entityName !== null">{{ row.entityName }}</template>
                  <code v-else>{{ row.violation.entity_id }}</code>
                </span>
              </p>
              <p v-if="row.violation.project_id !== null" class="diag-violation-project">
                {{
                  t('settings.violation.projectLine', {
                    projectId: row.projectName ?? row.violation.project_id,
                  })
                }}
              </p>
              <p v-if="row.fact !== null" class="diag-violation-fact">
                {{ t(row.fact.key, row.fact.params) }}
              </p>
            </li>
          </ul>
        </template>
      </div>
    </div>

    <!-- The diagnostic records (LOG-005's diagnostic half): the
         loading / empty / rows claims never overlap, and a failed
         read renders no claim (the envelope sits in the region). -->
    <div class="ps-field diag-records">
      <h4 class="diag-records-title">{{ t('settings.diagnosticsRecordsTitle') }}</h4>
      <p class="ps-hint">{{ t('settings.diagnosticsRecordsHint') }}</p>

      <!-- The body's claims never overlap (the round-1 P2-1 fix):
           the empty claim also rests on a FILLED page (a page of user
           rows makes "no diagnostic records" a claim about the whole
           journal — exactly the false-claim class the truncation
           reading avoids; the notice alone speaks there); the notice
           rests on a FAILED read (it must not describe a list that
           is not on screen). -->
      <p class="ps-hint diag-state" aria-live="polite" :hidden="!recordsLoading">
        {{ t('settings.diagnosticsRecordsLoading') }}
      </p>
      <p
        class="ps-hint diag-state"
        :hidden="recordsLoading || recordsFailed || pageFilled || recordViews.length > 0"
      >
        {{ t('settings.diagnosticsRecordsEmpty') }}
      </p>
      <ul
        v-if="!recordsLoading && !recordsFailed && recordViews.length > 0"
        class="diag-records-list"
      >
        <li v-for="row in recordViews" :key="row.entry.id" class="diag-record">
          <span class="diag-record-when">{{ row.when }}</span>
          <span class="diag-record-label">{{ t(row.label.key, row.label.params) }}</span>
          <code v-if="row.entry.entity_id !== null" class="diag-record-id">{{
            row.entry.entity_id
          }}</code>
          <span v-if="row.result !== null" class="chip act-res" :class="resultClass[row.result]">{{
            t(RESULT_KEYS[row.result])
          }}</span>
        </li>
      </ul>
      <p
        v-if="pageFilled && !recordsLoading && !recordsFailed"
        class="ps-hint diag-more"
        aria-live="polite"
      >
        {{ t('settings.diagnosticsRecordsMore', { shown: n(recordViews.length) }) }}
      </p>
    </div>

    <!-- The logs folder: the opener (the data root — the copy says
         where the files live) and the SEC-008 reminder, persistent
         beside the control (reading 5). -->
    <div class="ps-field diag-logs">
      <div class="set-buttons">
        <button type="button" class="btn btn-ghost" @click="openLogsFolder">
          {{ t('settings.diagnosticsOpenLogs') }}
        </button>
      </div>
      <p class="ps-hint">{{ t('settings.diagnosticsLogsHint') }}</p>
      <p class="ps-hint diag-paths" role="note">{{ t('settings.diagnosticsPathsHint') }}</p>
    </div>
  </section>
</template>
