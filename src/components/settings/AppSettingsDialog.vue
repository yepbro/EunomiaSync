<script lang="ts">
// The dialog's contract types (T-149): the window is self-contained
// (the VOID payload — it reads the settings store itself, the
// ActivityDialog posture, D-302 reading 2) and closes with the
// canonical 'close'.
export type AppSettingsResult = 'close'
</script>

<script setup lang="ts">
// The app Settings window (T-206, DEF-001…005, §6.5; the mock-up's
// #settings-dialog, docs/prototype/index.html 3368–3621) on the T-149
// dialog contract — BaseModal (size lg) driven by the owner's Dialog
// object (the shell-local owner in App.vue; the §11.3 Ctrl/Cmd+, row
// is the card's named entry). Six vertical sections in one
// scrollable body, one component each (the T-367 structure; the
// Diagnostics tail joined with T-210 — read-only, no draft).
//
// THE STORE IS THE STATE: the window reads the settings store
// (T-156/D-284 — the §7.10 `settings_get`/`settings_set` behind the
// wire → view-model boundary) and applies every control change
// through `save()`. There is NO Save button (DEF-001): the Defaults
// section commits on every control event, and the static status line
// says the settings are applied immediately.
//
// - THE OPENING LOAD: every opening runs `store.load()` (the
//   ActivityDialog posture, T-213) — every opening is a fresh mount
//   (T-149 point 4) plus a fresh read, so DEF-001's "reopening the
//   window syncs the controls with the stored settings" is
//   structural. THE DRAFT SEEDS FROM THE OPENING READ once it
//   settles — never from a cached map: the store outlives the
//   window, and a cached map can disagree with the wire (a save
//   committed while the previous opening was closing has its store
//   install superseded by the reopen's read — the read's answer is
//   the wire's truth, and seeding from it heals the controls).
//   While the read is in flight the window renders a loading line (a
//   persistent polite live region toggled hidden — the
//   activity.loading posture; a region that only mounts with its
//   text is not reliably announced). A FAILED read — over a cached
//   map or not — leaves no controls: the draft seeds only from a
//   successful read (showing the cache would claim a freshness the
//   failed read just denied, and a stale-cache edit would write stale
//   members back over the wire's newer values); the §7.10 envelope
//   renders in the error region (the store fabricates no defaults,
//   D-284) and reopening retries.
//
// - THE DRAFTS (the fold targets, one per EDITABLE group): seeded
//   once per opening from the opening read's answer — the defaults
//   group (T-206), the Backups retention scalar and the Scanning
//   group (T-207), the history scalar and the log group (T-208), and
//   the update flag scalar (T-209; the single-member group's scalar
//   posture) — then each section folds its emissions into its draft
//   (the M4 field holds the typed text locally and emits only valid
//   values; the Scanning section folds whole scan groups, the Logs
//   section whole log pairs). The drafts exist because consecutive
//   control changes across an in-flight save must not lose changes
//   (the D-304 same-tick caveat's async twin): the fold lands
//   synchronously, each commit saves the WHOLE drafted map. ONE
//   serialized loop serves every group — a per-section loop would
//   race two `settings_set` writes, which the serialization exists to
//   prevent. The number fields' §6.5 ranges come from the imported
//   `settingNumberRanges` table — never the DEV seed (the T-212
//   boundary; D-284's recorded purpose for the range table).
//
// - APPLY-ON-CHANGE, SERIALIZED: one save in flight for the WHOLE
//   window; a fold during flight marks a pending convergence, and
//   when the flight settles the loop re-saves — the follow-up save
//   diffs against the freshly installed map, so it carries only the
//   true delta. A fold that converges back onto the installed map
//   (revert-and-reapply inside one flight) is a NO-OP ask: the
//   iteration skips the dial — the store refuses empty diffs, and
//   calling would be the caller bug its alarm names. A refusal
//   renders the §7.10 envelope in BaseModal's error region; the
//   region clears on every new ask (the T-160 posture); the store
//   touches nothing on refusal (DEF-001's "the previous value
//   stays") while the draft keeps the user's value visible. No
//   control rests and the window closes freely mid-save: the wire
//   commits regardless; the store's install follows the generation
//   gate (a reopen's read supersedes a still-in-flight save's
//   install — the reopened window's draft then seeds from the wire's
//   truth, see the opening load above), and this window never calls
//   hide() programmatically (no stale-tail hazard).
//
// - THE UPDATES SECTION is live (T-209): the check-at-startup flag
//   folds into the update draft and rides the ONE ask (§6.5
//   `update.check_on_start`); the section's openings are the window's
//   — "Check for updates" opens the About window and starts the check
//   (UPD-001: the payload's `startCheck` intent; the T-211 follow-up
//   absorbed), "About…" opens it bare (UPD-005 — the window's one
//   production opener), "Excluded paths…" opens the D-10 exclusions
//   window (D-310's recorded deferral: the wiring lands here, the
//   window is self-contained since T-167), and "Archived projects…"
//   opens the D-10 archived window (T-439/D-396 reading 6: the window
//   reads the projects store's include_archived list, so the opening
//   carries no data — the D-331 recorded-inert reading retired with
//   the seed stand-in). The openings go through the app-level owner
//   (useAppDialogs — the T-149 registry; the About window STACKS on
//   top per BaseModal's native order, the Settings window stays
//   mounted underneath and About's close returns to it).
//
// DEF-005 needs no code: the UI provides no path from the defaults
// section that mutates existing projects — the section's writes go
// only to the `default.*` keys through the store's diff. The
// section's hint carries the user-facing sentence.
import { computed, onMounted, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '../ui/BaseModal.vue'
import { toResult, type Dialog } from '../ui/useDialog'
import { useAppDialogs } from '../ui/app-dialogs'
import type { AppErrorWire } from '../../ipc'
import { useSettingsStore } from '../../stores/settings/store'
import { toChanges } from '../../stores/settings/mappers'
import { settingNumberRanges, type Settings } from '../../stores/settings/types'
import SettingsDefaultsSection from './SettingsDefaultsSection.vue'
import SettingsBackupsSection from './SettingsBackupsSection.vue'
import SettingsScanningSection from './SettingsScanningSection.vue'
import SettingsLogsSection from './SettingsLogsSection.vue'
import SettingsUpdatesSection from './SettingsUpdatesSection.vue'
import SettingsDiagnosticsSection from './SettingsDiagnosticsSection.vue'
import { fireAndForget } from '../../lib/fire-and-forget'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: Dialog<void, AppSettingsResult>
}>()

const { t } = useI18n()

const titleId = useId()

const store = useSettingsStore()

/** The app-level dialog owner (the T-149 registry): the Updates
 * section's openings dial it (the About/Excluded windows). A mount
 * outside the provider scope is a wiring bug — the injection throws
 * (the loud posture). */
const appDialogs = useAppDialogs()

/**
 * The opening load (the ActivityDialog posture): a fresh read per
 * opening — DEF-001's reopen-sync is this plus the fresh mount. The
 * draft seeds from THIS opening's read once it settles — never from
 * a cached map: the store outlives the window, and a cached map may
 * disagree with the wire (a save committed while the previous
 * opening was closing has its install superseded by this opening's
 * read — the read's answer is the wire's truth, and seeding from it
 * heals the controls). Before the seed the window claims no values
 * (the store fabricates no defaults, D-284); a failed read leaves no
 * draft — NO controls render, a cached map or not (showing the cache
 * would claim a freshness the failed read just denied), the envelope
 * renders in the error region and reopening retries.
 */
onMounted(async () => {
  await store.load()
  // Only a SUCCESSFUL read seeds the drafts: over a failed read the
  // cached map stays in the store but the window shows no controls —
  // showing the cache would claim a freshness the failed read just
  // denied, and a stale-cache edit would write stale members back
  // over the wire's newer values (the revert hazard through the
  // failure door). Reopening retries. The seeds COPY their groups
  // (the drafts own their objects and lists — a fold must never
  // mutate the store's installed map in place).
  if (store.values !== null && !store.loadFailed) {
    defaultsDraft.value = { ...store.values.default }
    backupDraft.value = store.values.backup.retention
    scanDraft.value = {
      maxDepth: store.values.scan.maxDepth,
      excludeNames: [...store.values.scan.excludeNames],
    }
    historyDraft.value = store.values.history.maxRevisions
    logDraft.value = { ...store.values.log }
    updateDraft.value = store.values.update.checkOnStart
  }
})

// --- Apply-on-change (DEF-001): the serialized save loop ---------------

/** The last refused save's §7.10 envelope; null renders nothing.
 * Cleared by every attempt (the Archived window's posture). */
const saveError = ref<AppErrorWire | null>(null)

/** One save in flight; a fold during flight converges after it. */
let saving = false
let pendingFold = false

/**
 * The defaults draft — the fold target of the Defaults section's
 * commits, seeded per opening from the opening read (onMounted above).
 * It is the mutation surface: the store installs what this window
 * saves.
 */
const defaultsDraft = ref<Settings['default'] | null>(null)

/**
 * The Backups fold target: the drafted retention (T-207). The M4
 * field holds the typed text locally and emits only a valid integer;
 * the emission folds here.
 */
const backupDraft = ref<number | null>(null)

/**
 * The Scanning fold target: the drafted scan group (T-207) — the
 * depth and the excluded names fold here synchronously, so
 * consecutive edits across an in-flight save never compose from a
 * stale map (the D-304 async-twin hazard: a fold that reads the
 * store's map mid-flight reverts the member that save is carrying).
 */
const scanDraft = ref<Settings['scan'] | null>(null)

/**
 * The History fold target: the drafted revisions limit (T-208) — the
 * single-member history group's scalar (the backupDraft posture).
 */
const historyDraft = ref<number | null>(null)

/**
 * The Log fold target: the drafted log group (T-208) — the entries
 * and days limits fold here synchronously, so consecutive edits
 * across an in-flight save never compose from a stale map (the same
 * D-304 async-twin hazard the scan draft guards).
 */
const logDraft = ref<Settings['log'] | null>(null)

/**
 * The Updates fold target: the drafted check-at-startup flag (T-209)
 * — the single-member update group's scalar (the historyDraft
 * posture). The section renders the draft and emits the toggled
 * boolean; the emission folds here and rides the ONE ask.
 */
const updateDraft = ref<boolean | null>(null)

/** Whether every draft has seeded (the loading line hides once ALL
 * six fold targets exist; the sections render on all six). */
const seeded = computed(
  () =>
    defaultsDraft.value !== null &&
    backupDraft.value !== null &&
    scanDraft.value !== null &&
    historyDraft.value !== null &&
    logDraft.value !== null &&
    updateDraft.value !== null,
)

/**
 * The serialized ask behind every section's commit: the ask clears
 * the error region, folds the CURRENT drafts into the next map and
 * runs the save loop — once now, once more per fold that arrived
 * during a flight (the follow-up diffs against the freshly installed
 * map, so only the true delta travels). A fold that converges back
 * onto the installed map is a no-op ask: the iteration runs the
 * STORE'S OWN diff walk (`toChanges` — one schema walk, the same
 * function the save dial uses; a hand-written member-by-member copy
 * would drift the moment a future editable group joins the window
 * without joining the copy) and SKIPS the dial on an empty diff —
 * the store refuses empty diffs, and calling would be the caller bug
 * its alarm names. A refusal renders and ends the loop unless
 * another fold arrived; the store's values stay untouched either way
 * (the store's own posture).
 */
async function ask(): Promise<void> {
  if (saving) {
    pendingFold = true
    return
  }
  saving = true
  try {
    do {
      saveError.value = null
      pendingFold = false
      const values = store.values
      // Unreachable through this window (the body renders only on a
      // settled map, and every fold target seeds with it): the loud
      // guard is the store's own save-before-load alarm's twin, not
      // a silent skip.
      if (
        values === null ||
        defaultsDraft.value === null ||
        backupDraft.value === null ||
        scanDraft.value === null ||
        historyDraft.value === null ||
        logDraft.value === null ||
        updateDraft.value === null
      ) {
        return
      }
      const next: Settings = {
        ...values,
        default: defaultsDraft.value,
        backup: { retention: backupDraft.value },
        scan: scanDraft.value,
        history: { maxRevisions: historyDraft.value },
        log: logDraft.value,
        update: { checkOnStart: updateDraft.value },
      }
      // The convergence skip: the store's own diff walk — an empty
      // diff is a no-op ask (a fold that converged back onto the
      // in-flight save's own value), and dialing it would be the
      // caller bug the store's empty-diff alarm names.
      if (toChanges(values, next).length === 0) break
      const outcome = await store.save(next)
      if (!outcome.ok) saveError.value = outcome.error
    } while (pendingFold)
  } finally {
    saving = false
  }
}

/** Folds the Defaults section's group into its draft and asks. */
async function commitDefaults(next: Settings['default']): Promise<void> {
  defaultsDraft.value = next
  await ask()
}

/** Folds the Backups section's retention into its draft and asks. */
async function commitBackup(retention: number): Promise<void> {
  backupDraft.value = retention
  await ask()
}

/** Folds the Scanning section's group into its draft and asks. */
async function commitScan(next: Settings['scan']): Promise<void> {
  scanDraft.value = next
  await ask()
}

/** Folds the Logs section's revisions limit into its draft and asks. */
async function commitHistory(maxRevisions: number): Promise<void> {
  historyDraft.value = maxRevisions
  await ask()
}

/** Folds the Logs section's log group into its draft and asks. */
async function commitLog(next: Settings['log']): Promise<void> {
  logDraft.value = next
  await ask()
}

/** Folds the Updates section's flag into its draft and asks. */
async function commitUpdate(checkOnStart: boolean): Promise<void> {
  updateDraft.value = checkOnStart
  await ask()
}

/** Opens the About window bare (UPD-005 — the section's "About…").
 * The window stacks on top (BaseModal's native order); this window
 * stays mounted underneath and About's close returns to it. */
function openAbout(): void {
  fireAndForget(appDialogs.open('help.about', {}))
}

/** Opens the About window AND starts the check (UPD-001 — the
 * section's "Check for updates"): the payload's `startCheck` intent
 * is the update card's scripted immediate click. */
function openAboutCheck(): void {
  fireAndForget(appDialogs.open('help.about', { startCheck: true }))
}

/** Opens the Excluded paths window (D-10 — the section's "Excluded
 * paths…"): the window is self-contained (the void payload, D-310
 * reading 1). */
function openExcluded(): void {
  fireAndForget(appDialogs.open('projects.excluded', undefined))
}

/** Opens the Archived projects window (D-10 — the section's
 * "Archived projects…"): the window is self-contained since T-439 (the
 * void payload, D-396 reading 3 — it reads the projects store's
 * include_archived list on mount; the seed stand-in the D-331 inert
 * reading rested on is gone, so the link dials the registry). */
function openArchived(): void {
  fireAndForget(appDialogs.open('projects.archived', undefined))
}

/** The error region's one envelope: a save refusal, else the opening
 * read's failure. With a cached map both can coexist (a refused edit
 * over a failed reopen read) — the save refusal wins, it is the
 * newer ask. */
const regionError = computed(() => saveError.value ?? store.loadError)

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => props.dialog.hide(toResult<AppSettingsResult>(raw))
</script>

<template>
  <BaseModal
    :open="props.dialog.open"
    size="lg"
    :labelled-by="titleId"
    :error="regionError"
    @close="onClose"
  >
    <form method="dialog" novalidate>
      <h2 :id="titleId">{{ t('settings.title') }}</h2>

      <div class="ps-body set-body">
        <!-- The loading line is a PERSISTENT polite live region
             toggled hidden (the activity.loading posture — a region
             that only mounts with its text is not reliably
             announced; the D-313 P3-3 correction): it shows while the
             opening read is in flight and no draft exists yet, hides
             once the draft seeds. Over a FAILED read the line stays
             hidden too — no controls render at all (the draft seeds
             only from a successful read; the store fabricates no
             defaults, D-284) and the error region above carries the
             envelope. -->
        <p class="ps-hint set-loading" aria-live="polite" :hidden="seeded || store.loadFailed">
          {{ t('settings.loading') }}
        </p>
        <template
          v-if="
            defaultsDraft !== null &&
            backupDraft !== null &&
            scanDraft !== null &&
            historyDraft !== null &&
            logDraft !== null &&
            updateDraft !== null &&
            store.values !== null
          "
        >
          <SettingsDefaultsSection :defaults="defaultsDraft" @commit="commitDefaults" />
          <SettingsBackupsSection
            :retention="backupDraft"
            :range="settingNumberRanges.backupRetention"
            @commit="commitBackup"
          />
          <SettingsScanningSection
            :scan="scanDraft"
            :range="settingNumberRanges.scanDepth"
            @commit="commitScan"
          />
          <SettingsLogsSection
            :revisions="historyDraft"
            :revisions-range="settingNumberRanges.historyRevisions"
            :log="logDraft"
            :log-entries-range="settingNumberRanges.logEntries"
            :log-days-range="settingNumberRanges.logDays"
            @commit-revisions="commitHistory"
            @commit-log="commitLog"
          />
          <SettingsUpdatesSection
            :check-on-start="updateDraft"
            @commit="commitUpdate"
            @open-about="openAbout"
            @open-about-check="openAboutCheck"
            @open-excluded="openExcluded"
            @open-archived="openArchived"
          />
          <!-- The Diagnostics section (T-210, D-333): read-only — no
               draft, no commit emit; it rides the settled gate like
               the other five sections. -->
          <SettingsDiagnosticsSection />
        </template>
      </div>

      <p v-if="store.values !== null" class="ps-hint set-status">{{ t('settings.statusLine') }}</p>

      <div class="modal-actions">
        <button value="close" class="btn btn-ghost">{{ t('settings.close') }}</button>
      </div>
    </form>
  </BaseModal>
</template>
