<script setup lang="ts">
// The §10 recovery-mode screen (T-219, spec.md:761's E_DB_CORRUPT row,
// NFR-007…010, NFR-021): the screen the app shows INSTEAD of the main
// window when the startup database open has failed the integrity
// check. The shell mounts it as a mode screen (D-330 reading 2) — not
// a dialog: no BaseModal, no Esc ownership, no close arm; the §10 row
// names no exit but the recovery itself.
//
// Facts (the §10 row's own list):
// - the data directory path — a prop from the shell's `app_info`
//   mount read (bindings.ts:36-45; D-049 publishes the DataRoot
//   before the open can fail, so the read answers in recovery mode
//   too); one read, one owner.
// - the `db-backups/` copies list — fetched here on mount through
//   `db_backups_list` (bindings.ts:56-60; the ActivityDialog window
//   posture: the screen fetches its own page). Served newest first;
//   the rows render the DTO's three facts — name, size, modified UTC
//   (bindings.ts:2398-2430; the copy's kind stays readable from the
//   name, never duplicated as a field, D-049's DTO ruling).
// - "Open data folder" — `app_open_data_folder` (bindings.ts:46-54,
//   the SEC-001 Rust-only opener). Not destructive: §10 confirms only
//   the recovery pair, so it sends immediately, no confirmation.
// - the destructive pair — "Restore the selected copy"
//   (`db_restore_backup`, the chosen copy's name back as
//   `backup_name`) and "Start with empty database" (`db_recreate`).
//   NFR-021 names both destructive and confirmed ON this screen,
//   outside UI-010's list (docs/spec.md:898): each runs only after the
//   shared ConfirmDialog's confirmation (T-150's renderer, locally
//   owned per the AboutUpdateCard posture), whose copy explains what
//   will happen including the preserve fact — the damaged database is
//   kept as `db-backups/pre-recovery-<UTC>.sqlite3`, never deleted
//   (bindings.ts:62-69/72-77, D-049's preserve mechanics).
//
// Post-success: a resolved command manages the reopened database (the
// command performs the hook's tail itself — D-049), so this screen
// emits `recovered` once and the shell re-probes; a healthy probe
// replaces this screen with the main window (D-330 reading 6).
//
// Failure postures: a refusal renders through AppErrorAlert in this
// screen's own region (the D-308 panel posture — the screen is the
// whole window, there is no outside-dialog region); a fresh ask clears
// the stale refusal (the D-317 posture); a rejection that is not the
// §7.10 envelope is a wiring bug and marks nothing (the facade's
// asAppErrorWire quiet posture). One destructive send in flight (the
// T-173 latch posture): both destructive buttons rest while any send
// is out. A non-empty selection is required before the restore arms.
//
// All user-visible strings come from the i18n catalog (UI-020); this
// screen's copy lives in src/locales/en/recovery.json.
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { asAppErrorWire, ipc, type AppErrorWire, type DbBackupInfo } from '../../ipc'
import { formatDateTime } from '../../date'
import AppErrorAlert from '../AppErrorAlert.vue'
import ConfirmDialog from '../ui/ConfirmDialog.vue'
import type { ConfirmPayload, ConfirmResult } from '../ui/ConfirmDialog.vue'
import { useDialog } from '../ui/useDialog'
import { fireAndForget } from '../../lib/fire-and-forget'

/** The data directory path, as the shell's `app_info` read reported it. */
const props = defineProps<{ dataDir: string }>()

/** The one outcome: the database is healthy again (D-330 reading 6). */
const emit = defineEmits<{ recovered: [] }>()

const { t } = useI18n()

// --- The copies list ------------------------------------------------------

/** The copies as `db_backups_list` served them (newest first). */
const copies = ref<readonly DbBackupInfo[]>([])
/** The mount read in flight. */
const loading = ref(true)
/** The read failed — the envelope when the contract held. */
const listError = ref<AppErrorWire | null>(null)
const listFailed = ref(false)

async function loadCopies(): Promise<void> {
  loading.value = true
  listError.value = null
  listFailed.value = false
  try {
    copies.value = await ipc.commands.dbBackupsList()
  } catch (caught: unknown) {
    listError.value = asAppErrorWire(caught)
    listFailed.value = true
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  fireAndForget(loadCopies())
})

/**
 * The copy's display facts: the size (the wire's saturating-u32 fact,
 * bindings.ts:2406-2411) and the modification time. The units are
 * binary; a saturated u32 reports honestly as ~4096 MiB.
 */
function copyFacts(copy: DbBackupInfo): string {
  const size =
    copy.size_bytes < 1024
      ? t('recovery.sizeBytes', { size: copy.size_bytes })
      : copy.size_bytes < 1024 * 1024
        ? t('recovery.sizeKib', { size: (copy.size_bytes / 1024).toFixed(1) })
        : t('recovery.sizeMib', { size: (copy.size_bytes / (1024 * 1024)).toFixed(1) })
  return t('recovery.copyFacts', { size, modified: formatDateTime(copy.modified_utc) })
}

// --- Selection ------------------------------------------------------------

/** The chosen copy's name (§10's "pick a copy"); null selects nothing. */
const selected = ref<string | null>(null)

// --- Open data folder -----------------------------------------------------

/**
 * `app_open_data_folder` (§7.10): a read-like convenience — never
 * confirmed, never latched (§10 confirms only the recovery pair). Its
 * rejection (the opener refused — no file manager, a plugin failure;
 * the wire form is the D-037 fallback with the `OpenerError` detail,
 * commands.rs:389-397) is a real screen fact and REPLACES the region's
 * content when it holds; an off-contract rejection lands as null and
 * may not ERASE a rendered refusal (the round-2 P3-1 fix — the quiet
 * posture "marks nothing", not "clears"; the D-317 fresh-intent clear
 * stays scoped to the destructive pair's own asks, whose handlers own
 * it).
 */
function openDataFolder(): void {
  ipc.commands.appOpenDataFolder().catch((caught: unknown) => {
    const wire = asAppErrorWire(caught)
    if (wire !== null) actionError.value = wire
  })
}

// --- The destructive pair --------------------------------------------------

/**
 * One destructive send in flight, guarding BOTH buttons: the restore
 * and the recreate are the same class of ask (a wholesale database
 * replacement), and a mixed in-flight state would let a second
 * replacement start while the first's reopen is running (the backend
 * serializes them with its own recovery mutex — D-049 — but the UI
 * still must not stack the asks). `reloading` is the refused restore's
 * list re-read (the round-2 P3-2 fix): the latch holds through it too,
 * so the re-arm window cannot re-send a name the folder no longer
 * serves before the re-read clears the selection.
 */
const sendInFlight = ref(false)
const reloading = ref(false)

/** The failed destructive send's §7.10 envelope, when the contract held. */
const actionError = ref<AppErrorWire | null>(null)

/** The copy a refused restore named (the params' bounded echo), when
 * the refusal is the copy-refusal class — the screen-local "where"
 * line renders it; other refusals render the alert alone. */
const refusedCopy = computed(() => {
  const name = actionError.value?.params.name
  return typeof name === 'string' && name !== '' ? name : null
})

/**
 * The ask the open confirmation belongs to; null while no confirmation
 * is open (the payload cannot say which button opened it — the dialog
 * object is shared, the ask is per-open, the D-317 window's posture).
 */
const pendingAction = ref<'restore' | 'recreate' | null>(null)

const confirm = useDialog<ConfirmPayload, ConfirmResult>()

/** The restore arms only with a selection and no ask or re-read out. */
const canRestore = computed(
  () => selected.value !== null && !sendInFlight.value && !reloading.value,
)

/** The latch expression the destructive controls rest on. */
const resting = computed(() => sendInFlight.value || reloading.value)

/**
 * The restore's announcement (T-525/D-468): the rest latch plus the
 * empty selection. The empty-handed member is structural by state yet
 * LIVE by transition — the refused restore's re-read clears the
 * selection under the focus BaseModal has returned to this button (an
 * APP-driven flip, the D-456 axis) — so it announces with the rest
 * instead of taking the native disable; `askRestore`'s `!canRestore`
 * guard is the blocking half across both members.
 */
const restoreAnnounced = computed(() => resting.value || selected.value === null)

function askRestore(): void {
  if (!canRestore.value) return
  pendingAction.value = 'restore'
  // A fresh ask clears the stale refusal (the D-317 posture): a
  // refusal above the new question invites misreading.
  actionError.value = null
  confirm.show({
    title: t('recovery.confirmRestoreTitle'),
    message: t('recovery.confirmRestoreMessage', { name: selected.value ?? '' }),
    confirmLabel: t('recovery.confirmRestoreGo'),
    cancelLabel: t('recovery.cancel'),
    tone: 'danger',
  })
}

function askRecreate(): void {
  if (resting.value) return
  pendingAction.value = 'recreate'
  actionError.value = null
  confirm.show({
    title: t('recovery.confirmRecreateTitle'),
    message: t('recovery.confirmRecreateMessage'),
    confirmLabel: t('recovery.confirmRecreateGo'),
    cancelLabel: t('recovery.cancel'),
    tone: 'danger',
  })
}

// The confirmation's answer (the AboutUpdateCard posture: the shared
// renderer closes through the dialog object; the owner watches the
// result). 'confirm' runs the pending ask; cancel/close sends nothing
// and keeps the selection — the retry stays possible.
watch(
  () => confirm.result,
  (verdict) => {
    if (verdict === null) return
    const action = pendingAction.value
    pendingAction.value = null
    if (verdict === 'confirm' && action !== null) fireAndForget(runConfirmed(action))
  },
)

/**
 * The confirmed send: the answer decides the screen's fate — resolved,
 * the database is healthy again and `recovered` fires exactly once
 * (the shell re-probes and replaces this screen); refused, the §7.10
 * envelope lands in the screen's region and the screen stays (§10's
 * own posture: the recovery not performed, the copies still offered).
 */
async function runConfirmed(action: 'restore' | 'recreate'): Promise<void> {
  sendInFlight.value = true
  actionError.value = null
  try {
    if (action === 'restore') {
      const name = selected.value
      // The ask's own guard selected a copy; an empty name here would
      // mean the selection moved between ask and confirm — not a
      // reachable UI state (the dialog blocks the screen's controls),
      // so the arm stays honest and re-asks nothing.
      if (name === null) return
      await ipc.commands.dbRestoreBackup(name)
    } else {
      await ipc.commands.dbRecreate()
    }
    emit('recovered')
  } catch (caught: unknown) {
    // A rejection that is not the §7.10 envelope is a wiring bug, not
    // a presentable error: marks nothing (the quiet posture), the
    // screen stays usable.
    actionError.value = asAppErrorWire(caught)
    if (actionError.value !== null && action === 'restore') {
      // The refused send re-reads the list (the round-1 P3-3 fix): the
      // vanished copy leaves the radios — the screen re-trues against
      // the folder instead of offering a send that re-fails. A
      // selection that is no longer served is cleared, so the restore
      // rests until the user re-picks. The latch HOLDS through the
      // re-read (the round-2 P3-2 fix): the re-arm window must not
      // re-send a name the folder no longer serves.
      reloading.value = true
      fireAndForget(
        loadCopies()
          .then(() => {
            if (
              selected.value !== null &&
              !copies.value.some((copy) => copy.name === selected.value)
            )
              selected.value = null
          })
          .finally(() => {
            reloading.value = false
          }),
      )
    }
  } finally {
    sendInFlight.value = false
  }
}
</script>

<template>
  <section class="recovery">
    <h1 class="recovery-title">{{ t('recovery.title') }}</h1>
    <p class="recovery-lead">{{ t('recovery.lead') }}</p>

    <!-- The data directory path (§10's first fact): the shell's
         app_info read, passed down. -->
    <div class="recovery-datadir">
      <h2 class="recovery-heading">{{ t('recovery.dataDirLabel') }}</h2>
      <p v-if="props.dataDir !== ''" class="recovery-path">
        <code>{{ props.dataDir }}</code>
      </p>
      <p v-else class="recovery-path recovery-path--missing">
        {{ t('recovery.dataDirUnavailable') }}
      </p>
      <button type="button" class="btn btn-ghost" @click="openDataFolder">
        {{ t('recovery.openDataFolder') }}
      </button>
    </div>

    <!-- The copies list (§10): the served order, the DTO's three
         facts. The empty list is its own honest state — restore has
         nothing to select, the other two actions stay live. -->
    <div class="recovery-copies">
      <h2 class="recovery-heading">{{ t('recovery.copiesTitle') }}</h2>

      <p v-if="loading" class="recovery-note" aria-live="polite">
        {{ t('recovery.loading') }}
      </p>
      <div v-else-if="listFailed" class="recovery-region">
        <AppErrorAlert
          v-if="listError !== null"
          :error="listError"
          context-key="recovery.listContext"
          recovery-mode
        />
        <p v-else class="recovery-note" role="alert">{{ t('recovery.listFailed') }}</p>
      </div>
      <p v-else-if="copies.length === 0" class="recovery-empty">{{ t('recovery.empty') }}</p>
      <fieldset v-else class="recovery-copies-list">
        <legend class="visually-hidden">{{ t('recovery.copiesLegend') }}</legend>
        <!-- The copy radios keep their native disable under the rest
             latch (the recorded deviation, T-507/D-447 reading 3): a
             send starts only from the destructive pair's clicks, so
             no focused radio ever transitions into the state. -->
        <label v-for="copy in copies" :key="copy.name" class="recovery-copy">
          <input
            v-model="selected"
            type="radio"
            name="recovery-copy"
            :value="copy.name"
            :disabled="resting"
          />
          <span class="recovery-copy-name">{{ copy.name }}</span>
          <span class="recovery-copy-facts">{{ copyFacts(copy) }}</span>
        </label>
      </fieldset>

      <!-- The destructive pair's refusal surface (the screen's own
           region — the D-308 panel posture). The refused copy's name
           is the screen's own fact (the E_VALIDATION params echo it
           bounded, D-049's validation paragraph) — the screen-local
           line answers UI-018's "where" beside the shared alert, whose
           where-row knows only path/project params (the round-1 P2-3
           fix). This screen owns the recovery-context fact (D-395):
           the recoveryMode prop makes the alert answer §10's own
           recovery remedy for codes whose §10 action presumes the main
           window's fields (a refused restore's E_VALIDATION no longer
           says "fix the field" on a screen without fields), while
           doable advice (retry, free up space) keeps its §10 row. -->
      <div v-if="actionError !== null" class="recovery-region">
        <p v-if="refusedCopy !== null" class="recovery-refused" role="alert">
          {{ t('recovery.copyRefused', { name: refusedCopy }) }}
        </p>
        <AppErrorAlert :error="actionError" context-key="recovery.actionContext" recovery-mode />
      </div>

      <div class="recovery-actions">
        <!-- The pair rests while a send is out (the T-173 latch
             posture, rule 7) — announced, not natively disabled
             (T-507/D-447, the D-437 idiom): the handlers' own guards
             block, focusability survives. Both restore members
             announce (T-525/D-468, the D-456 axis): the rest is the
             in-flight fact; the empty selection is structural by
             state but its flip is APP-driven and live under focus —
             the refused restore's re-read can clear the selection
             under the focus BaseModal returned to this button — so
             the native disable leaves the button entirely. -->
        <button
          type="button"
          class="btn btn-primary"
          :class="{ 'btn-resting': restoreAnnounced }"
          :aria-disabled="restoreAnnounced || undefined"
          @click="askRestore"
        >
          {{ t('recovery.restore') }}
        </button>
        <button
          type="button"
          class="btn btn-ghost"
          :class="{ 'btn-resting': resting }"
          :aria-disabled="resting || undefined"
          @click="askRecreate"
        >
          {{ t('recovery.recreate') }}
        </button>
      </div>
    </div>

    <!-- The shared confirmation renderer (T-150), locally owned — the
         AboutUpdateCard posture. -->
    <ConfirmDialog v-if="confirm.open" :dialog="confirm" />
  </section>
</template>
