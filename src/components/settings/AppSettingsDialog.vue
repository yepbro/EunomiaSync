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
// is the card's named entry). Five vertical sections in one
// scrollable body, one component each (the T-367 structure).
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
// - THE DEFAULTS DRAFT: seeded once per opening from the opening
//   read's answer, then the section folds SchemeFields' emissions
//   into it. The draft exists because consecutive control changes
//   across an in-flight save must not lose changes (the D-304
//   same-tick caveat's async twin): the fold lands synchronously,
//   each commit saves the WHOLE draft group.
//
// - APPLY-ON-CHANGE, SERIALIZED: one save in flight; a fold during
//   flight marks a pending convergence, and when the flight settles
//   the loop re-saves — the follow-up save diffs against the
//   freshly installed map, so it carries only the true delta. A fold
//   that converges back onto the installed map (revert-and-reapply
//   inside one flight) is a NO-OP ask: the iteration skips the dial —
//   the store refuses empty diffs, and calling would be the caller
//   bug its alarm names. A refusal renders the §7.10 envelope in
//   BaseModal's error region; the region clears on every new ask
//   (the T-160 posture); the store touches nothing on refusal
//   (DEF-001's "the previous value stays") while the draft keeps the
//   user's value visible. No control rests and the window closes
//   freely mid-save: the wire commits regardless; the store's
//   install follows the generation gate (a reopen's read supersedes
//   a still-in-flight save's install — the reopened window's draft
//   then seeds from the wire's truth, see the opening load above),
//   and this window never calls hide() programmatically (no
//   stale-tail hazard).
//
// - THE OTHER SECTIONS stay the T-367 skeleton (T-207/T-208/T-209's
//   cards) with their value props re-plugged from the store's
//   settled values and the imported `settingNumberRanges` table —
//   never the DEV seed (the T-212 boundary; D-284's recorded purpose
//   for the range table). The number sections get the clean error
//   state (null): the range-error arm is T-207's behavior card.
//
// DEF-005 needs no code: the UI provides no path from the defaults
// section that mutates existing projects — the section's writes go
// only to the `default.*` keys through the store's diff. The
// section's hint carries the user-facing sentence.
import { computed, onMounted, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '../ui/BaseModal.vue'
import { toResult, type Dialog } from '../ui/useDialog'
import type { AppErrorWire } from '../../ipc'
import { useSettingsStore } from '../../stores/settings/store'
import { settingNumberRanges, type Settings } from '../../stores/settings/types'
import SettingsDefaultsSection from './SettingsDefaultsSection.vue'
import SettingsBackupsSection from './SettingsBackupsSection.vue'
import SettingsScanningSection from './SettingsScanningSection.vue'
import SettingsLogsSection from './SettingsLogsSection.vue'
import SettingsUpdatesSection from './SettingsUpdatesSection.vue'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: Dialog<void, AppSettingsResult>
}>()

const { t } = useI18n()

const titleId = useId()

const store = useSettingsStore()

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
  // Only a SUCCESSFUL read seeds the draft: over a failed read the
  // cached map stays in the store but the window shows no controls —
  // showing the cache would claim a freshness the failed read just
  // denied, and a stale-cache edit would write stale members back
  // over the wire's newer values (the revert hazard through the
  // failure door). Reopening retries.
  if (store.values !== null && !store.loadFailed) {
    defaultsDraft.value = { ...store.values.default }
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
 * The defaults draft — the fold target of the section's commits,
 * seeded per opening from the opening read (onMounted above). It is
 * the mutation surface: the store installs what this window saves.
 */
const defaultsDraft = ref<Settings['default'] | null>(null)

/**
 * Whether one §6.5 default group equals another, member by member
 * (the convergence guard: a fold that lands back on the in-flight
 * save's own value is a no-op ask, not a save).
 */
function sameDefaults(a: Settings['default'], b: Settings['default']): boolean {
  return (
    a.scheme === b.scheme &&
    a.baseName === b.baseName &&
    a.extraLocal === b.extraLocal &&
    a.extraLocalPos === b.extraLocalPos &&
    a.extraProject === b.extraProject &&
    a.extraProjectPos === b.extraProjectPos
  )
}

/**
 * Folds the section's group into the draft and applies it: the ask
 * clears the error region, and the save loop runs the store's save —
 * once now, once more per fold that arrived during a flight (the
 * follow-up diffs against the freshly installed map, so only the
 * true delta travels). A fold that converges back onto the
 * installed map is a no-op ask: the iteration skips the dial (the
 * store refuses empty diffs — calling would be the caller bug its
 * alarm names) and ends the loop. A refusal renders and ends the
 * loop unless another fold arrived; the store's values stay
 * untouched either way (the store's own posture).
 */
async function commitDefaults(next: Settings['default']): Promise<void> {
  defaultsDraft.value = next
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
      // settled map): the loud guard is the store's own
      // save-before-load alarm's twin, not a silent skip.
      if (values === null || defaultsDraft.value === null) return
      if (sameDefaults(values.default, defaultsDraft.value)) break
      const outcome = await store.save({ ...values, default: defaultsDraft.value })
      if (!outcome.ok) saveError.value = outcome.error
    } while (pendingFold)
  } finally {
    saving = false
  }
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
        <p
          class="ps-hint set-loading"
          aria-live="polite"
          :hidden="defaultsDraft !== null || store.loadFailed"
        >
          {{ t('settings.loading') }}
        </p>
        <template v-if="defaultsDraft !== null && store.values !== null">
          <SettingsDefaultsSection :defaults="defaultsDraft" @commit="commitDefaults" />
          <SettingsBackupsSection
            :value="store.values.backup.retention"
            :range="settingNumberRanges.backupRetention"
            :error="null"
          />
          <SettingsScanningSection
            :depth="store.values.scan.maxDepth"
            :range="settingNumberRanges.scanDepth"
            :error="null"
            :exclude-names="store.values.scan.excludeNames"
          />
          <SettingsLogsSection
            :revisions="store.values.history.maxRevisions"
            :revisions-range="settingNumberRanges.historyRevisions"
            :revisions-error="null"
            :log-entries="store.values.log.maxEntries"
            :log-entries-range="settingNumberRanges.logEntries"
            :log-entries-error="null"
            :log-days="store.values.log.maxDays"
            :log-days-range="settingNumberRanges.logDays"
            :log-days-error="null"
          />
          <SettingsUpdatesSection :check-on-start="store.values.update.checkOnStart" />
        </template>
      </div>

      <p v-if="store.values !== null" class="ps-hint set-status">{{ t('settings.statusLine') }}</p>

      <div class="modal-actions">
        <button value="close" class="btn btn-ghost">{{ t('settings.close') }}</button>
      </div>
    </form>
  </BaseModal>
</template>
