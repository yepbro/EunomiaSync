<script lang="ts">
// The session's install fact (UPD-001, review round 1 P2-3): "After an
// install, About shows 'Installed — restart to apply'" must survive
// About's own close/reopen — the card unmounts with the window, so the
// fact lives at this module's scope (the BaseModal open-registry
// idiom): set on the `installed` outcome, consulted by every settled
// render, cleared by nothing. A restart reloads the webview and this
// module with it — the fact's own lifetime is the session, which is
// exactly the pre-restart window the line describes.
import { ref } from 'vue'

const installedThisSession = ref(false)

/**
 * The specs' reset seam: the fact above is module state (the
 * BaseModal open-registry idiom), so a test that stages an install
 * must be able to start from the fresh-session posture. The app never
 * calls this — the fact's own lifetime is the session.
 */
export function resetSessionInstallFact(): void {
  installedThisSession.value = false
}
</script>

<script setup lang="ts">
// The About window's update card (T-211, UPD-001…003, UPD-006, REL-002,
// §10's E_UPDATE_FAILED row) — the spec's "update dialog" region. It is
// NOT a window of its own: UPD-001/002 (docs/spec.md:570) is the
// behavioral truth — the result, the install confirmation and the
// installed line are shown IN About — so the card is a region component
// locally owned by AboutDialog (the T-149 owner rule), rendered inside
// its `.about-update` block and lifting its §7.10 envelopes upward via
// the typed `error` emit (AboutDialog renders them in BaseModal's error
// region, the UI-011/D-260 position). The markup follows the mock-up
// demo's state renderings (app.js ~4944–5048): the hint lines, the
// accent chips and the change list are the ported classes about.css
// already carries.
//
// The wire contract (T-372/D-254's outcome, T-135/D-245's install):
//
// - The at-rest state is the startup verdict, read on mount from
//   `updateStartupStatus()` — UPD-001's "the startup verdict is
//   readable without another request" — and RE-READ once a second while
//   the `checking` literal is the shown at-rest state (the resolution
//   poll, T-436/D-392: the contract has no completion event, so a check
//   live at open time must be discovered by re-reads). The six closed
//   literals render honestly (notStarted/failed → the "Last check:
//   never" line, the failure itself in the error region; checking → the
//   checking line; disabled → the settings-off line; cancelled → the
//   cancelled line; completed → the verdict's own rendering).
// - The button runs `updateCheck()`: `completed` installs the result
//   verbatim (UPD-002/REL-002 — version chip, the notes split per
//   non-empty line into the change-list bullets, each line rendered
//   verbatim), `cancelled` folds back to the at-rest state — the
//   protocol state is never an error and never a false verdict
//   (D-254); a rejection lands in the error region and leaves the card
//   usable ("update not installed; work continues", §10).
// - "Download and install" sends `updateInstall(null)` FIRST — D-245's
//   recorded flow (the sync_run confirm_empty precedent): the
//   backend's sync gate refuses before any confirmation UI when a sync
//   is live, and `needsConfirmation` is the wire telling the card to
//   ask. The ask is the shared ConfirmDialog (T-150/D-276) locally
//   owned via useDialog; 'confirm' re-calls with `true`. Nothing
//   downloads before the verdict — both backends guarantee the
//   protocol arm starts nothing.
// - The sync gate's reactive source is the sync store's `isRunning`
//   (T-155 — the frontend's single owner of the is_running fact), with
//   a fresh `load()` on mount (a stale warm store must not disable an
//   honest state). The backend's E_SYNC_RUNNING gate remains the
//   authority; the structural sync-locked disable and the demo's hint
//   line are the honest UI over it. No run can START while About is
//   open (every entry is gated under a modal, D-288), so the
//   read-on-open fact stays live for the card's session.
// - Closing About tears the card down (BaseModal's mount-on-demand);
//   `onBeforeUnmount` calls `updateCancel()` when a check may be live —
//   the card's own flow in flight, or the mount read answered
//   `checking` (a live startup check the card has positive knowledge
//   of). The confirmed install is deliberately NOT cancellable
//   (D-254: `update_install` is outside the cancel slot). The
//   `updateCheck` promise may settle after the unmount (the cancel
//   answers `cancelled`); its fold writes dead refs harmlessly.
//
// The generation counter guards the two reads that can overlap (the
// mount read and an early button click share it): only the newest
// intent's answer may land, the ExcludedPathsDialog posture (D-310).
//
// The T-209 opening intent (`autoCheck` — the payload's `startCheck`
// member the Settings button passes) is the SCRIPTED IMMEDIATE CLICK:
// the card runs its own check flow at mount, beside the standard
// startup read. That is exactly the overlap the generation counter
// already names ("the dialog opens, the user clicks immediately") —
// no new flow: the check's arms, its guards and the close-cancel seam
// are the button flow's, the newest intent's answer lands.
import { computed, onBeforeUnmount, onMounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { asAppErrorWire, ipc, type AppErrorWire } from '../../ipc'
import type {
  UpdateCheckOutcomeWire,
  UpdateCheckResultWire,
  UpdateInstallOutcomeWire,
  UpdateStartupStatusWire,
} from '../../ipc/contract'
import { useSyncStore } from '../../stores/sync/store'
import ConfirmDialog from '../ui/ConfirmDialog.vue'
import type { ConfirmPayload, ConfirmResult } from '../ui/ConfirmDialog.vue'
import { useDialog } from '../ui/useDialog'
import { fireAndForget } from '../../lib/fire-and-forget'

const emit = defineEmits<{ error: [error: AppErrorWire | null] }>()

const props = defineProps<{
  /**
   * The T-209 opening intent: the About window was opened with the
   * check to run at once (the Settings "Check for updates" button —
   * the payload's `startCheck` member). The card runs its own check
   * flow at mount, beside the standard startup read: the scripted
   * immediate click, the generation counter's documented overlap —
   * the newest intent's answer lands. The bare opening (the "About…"
   * button) leaves it false: the at-rest state renders the startup
   * verdict, nothing dials.
   */
  readonly autoCheck?: boolean
}>()

const { t } = useI18n()

/** The sync store: the is_running fact's frontend owner (T-155). */
const sync = useSyncStore()

/**
 * The card's phase: the at-rest state renders the startup verdict, the
 * check flight and the checked verdict are the button flow's facts, and
 * the installed line is the only success UPD-001 names. The confirmed
 * install's flight rides the separate `installing` latch so the
 * available card stays visible under it (the download is long; the
 * change list must not blink away).
 */
type Phase = 'idle' | 'checking' | 'checked' | 'installed'
const phase = ref<Phase>('idle')
const installing = ref(false)
/** The startup verdict (the at-rest state's fact); null until it lands. */
const startup = ref<UpdateStartupStatusWire | null>(null)
/** The button flow's held verdict (the checked state's fact). */
const result = ref<UpdateCheckResultWire | null>(null)

/**
 * The shared read generation: the mount read and the button check can
 * overlap (the dialog opens, the user clicks immediately); only the
 * newest intent's answer may land — a stale answer must not bury a
 * newer one (the ExcludedPathsDialog posture).
 */
let readGeneration = 0

/**
 * The rendering state the template shows — one closed shape per visual
 * state, derived from the phase and the held verdicts. The wire values
 * travel verbatim; nothing here composes prose the wire did not carry.
 */
type Shown =
  | { kind: 'never' }
  | { kind: 'checking' }
  | { kind: 'checkDisabled' }
  | { kind: 'checkCancelled' }
  | { kind: 'upToDate'; version: string }
  | { kind: 'available'; version: string; notes: string | null; currentVersion: string }
  | { kind: 'installed' }

/** The verdict's own rendering, verbatim from the wire. */
function renderResult(held: UpdateCheckResultWire): Shown {
  if (!held.available) return { kind: 'upToDate', version: held.current_version }
  // The wire guarantees version-when-available (bindings.ts:5250–5252);
  // a verdict that lies is a mapper-grade contract bug and throws
  // loudly instead of rendering an empty chip.
  if (held.version === null || held.version === undefined) {
    throw new Error('an available update verdict without a version')
  }
  return {
    kind: 'available',
    version: held.version,
    notes: held.notes ?? null,
    currentVersion: held.current_version,
  }
}

const shown = computed<Shown>(() => {
  if (phase.value === 'checking') return { kind: 'checking' }
  // UPD-001's post-install line outlives the card instance (the
  // module fact above): once installed this session, every settled
  // state renders the installed line — the feed still announces the
  // same release (the running version is old until the restart), so
  // re-offering it would invite a second install.
  if (phase.value === 'installed' || installedThisSession.value) {
    return { kind: 'installed' }
  }
  if (phase.value === 'checked') {
    const held = result.value
    if (held === null) throw new Error('the checked phase without a held verdict')
    return renderResult(held)
  }
  // At rest: the startup verdict renders (UPD-001's no-second-request
  // read); until it lands the honest line is the never-checked one.
  const status = startup.value
  if (status === null || status.status === 'notStarted' || status.status === 'failed') {
    return { kind: 'never' }
  }
  if (status.status === 'checking') return { kind: 'checking' }
  if (status.status === 'disabled') return { kind: 'checkDisabled' }
  if (status.status === 'cancelled') return { kind: 'checkCancelled' }
  return renderResult(status.result)
})

/**
 * The change-list bullets: the wire's single `notes` string split per
 * line, each line VERBATIM (the round-1 P3-5 — the trim serves only
 * the emptiness test, never the rendered text; escaped text, no
 * markdown pipeline — SEC-005's markdown_preview serves the Help
 * articles, not updater notes). A null notes is the wire's honest "no
 * change list" and renders no list.
 */
const changes = computed<readonly string[]>(() => {
  if (shown.value.kind !== 'available' || shown.value.notes === null) return []
  return shown.value.notes.split('\n').filter((line) => line.trim() !== '')
})

/** The check button's rest: ANY wire work in flight (its own check,
 * or the confirmed install) holds the button announced — T-507/D-447:
 * `aria-disabled` + the dim class, no native disable, the guard in
 * `checkNow` blocks; the label flips the demo's "Checking…" way
 * (app.js ~4959–4962). */
const checkDisabled = computed(() => phase.value === 'checking' || installing.value)

/**
 * The sync gate's UI half (UPD-003, the AC): the install button rests
 * while a sync holds the SYS-004 flag — the store's fact, refreshed by
 * the mount's own read. The backend's E_SYNC_RUNNING gate is the
 * authority; this is its honest surface. STRUCTURAL dead-at-open
 * (T-507/D-447 reading 4): no run can START while About stands (every
 * entry is gated under a modal, D-288), so a focused install button
 * can never transition into this state — the arm stays the native
 * disable.
 */
const syncInstallLocked = computed(() => sync.isRunning)

/** The install button's in-flight rest (the flight latch — a
 * double-click cannot re-send while the confirmed call runs); the
 * announced arm over the structural sync gate above (T-507/D-447). */
const installDisabled = computed(() => installing.value || syncInstallLocked.value)

/**
 * The failure surface: the flow's §7.10 envelopes lift to the About
 * window's error region (the emit; AboutDialog renders them through
 * BaseModal's UI-011 position). A rejection that is not an envelope is
 * a wiring bug — the quiet posture keeps the previous state (the
 * facade guard's recorded rule); the card never pretends a non-error
 * was one.
 */
function surface(caught: unknown): void {
  const error = asAppErrorWire(caught)
  if (error !== null) emit('error', error)
}

async function readStartup(): Promise<void> {
  const mine = ++readGeneration
  try {
    const status = await ipc.commands.updateStartupStatus()
    // The VALUE lands regardless of the generation (review round 1
    // P2-1): the rendering hierarchy (`shown`) gives the check flow
    // priority over the at-rest verdict, so a late startup answer
    // cannot bury a newer intent's result — it can only restore the
    // at-rest line after a fold. The T-209 opening intent discards
    // nothing: the scripted immediate click keeps the settled-verdict
    // knowledge a settled read gives the button flow (the failure arm
    // renders the verdict, the close seam's knowledge survives the
    // auto check; without this, the synchronous generation bump of
    // the scripted click would discard the read's answer forever).
    startup.value = status
    // The `failed` literal is a SUCCESSFUL wire answer carrying the §10
    // envelope the startup path logged (spec §7.10's updater notes):
    // the card lifts it into the region — the at-rest line stays
    // ("Last check: never"), the story renders where errors render.
    // THE ENVELOPE ARM STAYS GENERATION-GATED (the round-2 P2-1
    // correction): a stale startup failure must not lift its envelope
    // over a newer intent's state — the region's latest-wins rule
    // (D-319); the value arm above is deliberately ungated.
    if (mine === readGeneration && status.status === 'failed') {
      emit('error', status.error)
    }
  } catch (caught: unknown) {
    if (mine !== readGeneration) return
    // No verdict arrived: the at-rest line stays ("Last check: never"),
    // the envelope lifts to the region. The card keeps working.
    surface(caught)
  }
}

/**
 * The stuck at-rest checking line's resolution poll (T-436, D-392 — the
 * house polling idiom's single home): the startup tail's completion has
 * no wire event (§7.10's status command IS the contract; the event
 * alternative was declined, D-319's round-1 P3-2), so while the stuck
 * line is shown the card re-reads `update_startup_status` once a second
 * until the verdict lands. The idiom's boundaries (D-392): the poll is
 * live exactly while `phase === 'idle' && shown.kind === 'checking'` —
 * the button flow's own checking display and the installed-line override
 * are outside it (a poll there could never change the shown state); any
 * resolve literal stops it through this watch, and the unmount stops it
 * too (onBeforeUnmount, before the close-calls-cancel seam).
 */
const STARTUP_POLL_INTERVAL_MS = 1000

let startupPollTimer: ReturnType<typeof setInterval> | null = null

function stopStartupPoll(): void {
  if (startupPollTimer !== null) {
    clearInterval(startupPollTimer)
    startupPollTimer = null
  }
}

/**
 * One poll tick: the re-read writes the SAME `startup` ref that feeds the
 * at-rest rendering (one fact, one source). The tick deliberately does
 * NOT ride `readStartup()`'s generation counter — bumping the shared
 * generation would discard a concurrent Check-button intent's answer and
 * hang the flight state (D-392 reading 5); the value arm is ungated
 * toward newer INTENTS for the same reason `readStartup`'s is. The
 * tick's own out-of-order arm stays gated (reading 5): `setInterval`
 * fires regardless of a hung predecessor, so an older read can land
 * after a newer one — the tick-local counter drops that stale landing
 * (it must not bury the newer verdict or lift over it; the D-331
 * round-2 P2-1 posture applied to the poll as a writer). A `failed`
 * answer lifts the §10 envelope only when the card is at rest at
 * landing time. The tick's own rejection is quiet: the stuck line
 * stays, the next tick retries (a background refresh failure is not a
 * presentable error).
 */
let startupPollTick = 0

async function pollStartupOnce(): Promise<void> {
  const tick = ++startupPollTick
  let status: UpdateStartupStatusWire
  try {
    status = await ipc.commands.updateStartupStatus()
  } catch {
    return
  }
  if (tick !== startupPollTick) return
  startup.value = status
  if (status.status === 'failed' && phase.value === 'idle') {
    emit('error', status.error)
  }
}

watch(
  () => phase.value === 'idle' && shown.value.kind === 'checking',
  (stuck) => {
    if (stuck && startupPollTimer === null) {
      startupPollTimer = setInterval(
        () => fireAndForget(pollStartupOnce()),
        STARTUP_POLL_INTERVAL_MS,
      )
    } else if (!stuck) {
      stopStartupPoll()
    }
  },
)

/**
 * The button check (UPD-001). `completed` installs the verdict
 * verbatim; `cancelled` folds back to the at-rest state — the newest
 * known verdict (the startup read's) stands, no error, no false
 * up-to-date (D-254); a rejection empties to the at-rest line with the
 * envelope in the region (non-blocking — the button stays live).
 */
async function checkNow(): Promise<void> {
  if (checkDisabled.value) return
  const mine = ++readGeneration
  emit('error', null)
  phase.value = 'checking'
  let answer: UpdateCheckOutcomeWire
  try {
    answer = await ipc.commands.updateCheck()
  } catch (caught: unknown) {
    if (mine !== readGeneration) return
    phase.value = 'idle'
    surface(caught)
    return
  }
  if (mine !== readGeneration) return
  if (answer.outcome === 'completed') {
    result.value = answer.result
    phase.value = 'checked'
    return
  }
  phase.value = 'idle'
}

/**
 * The card's own confirmation dialog (the internal-chain useDialog
 * idiom; the editor's chain posture keeps it a template sibling — the
 * card is a multi-root fragment, so the confirm's own form and
 * BaseModal's topmost-Esc registry stay isolated inside the About
 * form's DOM). */
const confirm = useDialog<ConfirmPayload, ConfirmResult>()

/** The version the available card names (either verdict's source), for
 * the confirmation's copy. */
const availableVersion = computed(() => {
  if (shown.value.kind !== 'available') throw new Error('the install intent without an offer')
  return shown.value.version
})

/**
 * The install intent (UPD-003): the unconfirmed call first — the wire
 * answers `needsConfirmation` (after its own sync gate) and the card
 * asks through the shared renderer; 'confirm' re-calls with `true`.
 * Any other outcome to an unconfirmed call is a contract lie (D-245:
 * the protocol arm is unconditional) and throws loudly. The gate's
 * disabled binding is the UI half; the handler's guard is the
 * disabled-blind double-click layer, held by the intent latch across
 * the round trip (a second click while the call runs sends nothing —
 * review round 1 P3-3). The offered version is SNAPSHOTTED at intent
 * time: a check flight can take the card away from the offer while the
 * call runs, and the answer then finds an expired intent — it bails
 * quietly (the wire's needsConfirmation is a protocol fact, not an
 * obligation to ask).
 */
let installIntentLive = false

async function startInstall(): Promise<void> {
  if (installDisabled.value || installIntentLive) return
  const offeredVersion = availableVersion.value
  installIntentLive = true
  emit('error', null)
  let answer: UpdateInstallOutcomeWire
  try {
    answer = await ipc.commands.updateInstall(null)
  } catch (caught: unknown) {
    installIntentLive = false
    surface(caught)
    return
  }
  installIntentLive = false
  if (shown.value.kind !== 'available') return
  if (answer.outcome !== 'needsConfirmation') {
    throw new Error(`update_install answered ${answer.outcome} without confirmation`)
  }
  confirm.show({
    title: t('about.installTitle'),
    message: t('about.installMessage', { version: offeredVersion }),
    confirmLabel: t('about.installConfirm'),
    cancelLabel: t('about.installCancel'),
    tone: 'primary',
  })
}

/**
 * The confirmation's typed verdicts: 'confirm' runs the confirmed
 * re-call; 'cancel' and 'close' leave everything as it stood — the
 * available card stays, nothing was ever started. The `null` emission
 * is NOT a verdict (useDialog.show() resets the result on every open —
 * the D-299 round-2 lesson; treating it as one would no-op the second
 * install of a window session).
 */
watch(
  () => confirm.result,
  (verdict) => {
    if (verdict === null) return
    if (verdict === 'confirm') fireAndForget(runConfirmedInstall())
  },
)

/**
 * The confirmed install: `installed` is UPD-001's only success line
 * ("Installed — restart to apply"); `upToDate` is the stale card — the
 * re-check found nothing newer (D-245), so the card folds to the
 * honest no-update state, re-composing the result with the
 * current_version the stale card already showed (the running app's own
 * field, the wire's one-source rule — both halves real wire facts,
 * nothing fabricated); a rejection keeps the available card (phase
 * `checked`) with the envelope in the region — retry possible, work
 * continues (§10). A `needsConfirmation` answer to a confirmed call is
 * a contract lie and throws loudly.
 */
async function runConfirmedInstall(): Promise<void> {
  installing.value = true
  emit('error', null)
  let answer: UpdateInstallOutcomeWire
  try {
    answer = await ipc.commands.updateInstall(true)
  } catch (caught: unknown) {
    installing.value = false
    surface(caught)
    return
  }
  installing.value = false
  if (answer.outcome === 'installed') {
    // The session fact (UPD-001, round-1 P2-3): the line must survive
    // About's close/reopen, so it lands at the module scope too.
    installedThisSession.value = true
    result.value = null
    phase.value = 'installed'
    return
  }
  if (answer.outcome === 'upToDate') {
    // The stale card's honest fold: the re-check found nothing newer.
    // The current_version re-composes from the shown offer (either
    // verdict's verbatim field — the wire's one-source rule).
    const currentVersion =
      shown.value.kind === 'available'
        ? shown.value.currentVersion
        : (result.value?.current_version ?? '')
    result.value = {
      available: false,
      current_version: currentVersion,
      version: null,
      notes: null,
    }
    phase.value = 'checked'
    return
  }
  throw new Error('update_install answered needsConfirmation for a confirmed call')
}

onMounted(() => {
  // The sync store's fresh read-on-open (reading 3): the disabled state
  // is built on the session's newest is_running fact, not a stale warm
  // snapshot. A failed load keeps the store's last fact — its own flags
  // carry the story; the backend gate stays the authority.
  fireAndForget(sync.load())
  fireAndForget(readStartup())
  // The T-209 opening intent: the scripted immediate click — the
  // card's own check flow starts at mount (see the prop's note). The
  // generation counter hands the mount read's answer to the newer
  // intent exactly as for a user click in the same tick.
  if (props.autoCheck) fireAndForget(checkNow())
})

// The close-calls-cancel seam (UPD-001, D-254): About's close tears the
// card down through BaseModal's mount-on-demand; a check that may still
// be live — the card's own flow, or a startup check the mount read saw —
// is cancelled here. The mount read NOT YET settled (startup null) is
// the unknown arm (review round 1 P3-6): a startup check may be live
// behind the in-flight read, and the idempotent no-op costs one IPC on
// close. The confirmed install is deliberately NOT cancellable (D-254:
// update_install is outside the cancel slot). The resolution poll's
// timer dies FIRST (D-392 reading 4, rule 7): no NEW tick starts once
// the teardown runs — a tick already in flight may still land and
// writes the dead refs harmlessly (the same posture as the cancelled
// check's fold above).
onBeforeUnmount(() => {
  stopStartupPoll()
  const checkLive =
    phase.value === 'checking' || startup.value === null || startup.value?.status === 'checking'
  if (checkLive) fireAndForget(ipc.commands.updateCancel())
})
</script>

<template>
  <div class="about-update">
    <!-- The check button's rest is the ANNOUNCED state (T-507/D-447,
         the D-437 idiom): the guard in checkNow blocks, the control
         keeps focusability through the wire work, the dim class
         carries the look. -->
    <button
      type="button"
      class="btn btn-primary"
      :class="{ 'btn-resting': checkDisabled }"
      :aria-disabled="checkDisabled || undefined"
      @click="checkNow()"
    >
      {{
        checkDisabled && phase === 'checking' ? t('about.checkingLabel') : t('about.checkUpdates')
      }}
    </button>
    <!-- The check's aria-live area (UPD-001…003): one state at a time,
         announced on every swap. -->
    <div class="about-check-result" aria-live="polite">
      <p v-if="shown.kind === 'checking'" class="ps-hint">{{ t('about.checkChecking') }}</p>

      <p v-else-if="shown.kind === 'never'" class="ps-hint">{{ t('about.checkNever') }}</p>

      <p v-else-if="shown.kind === 'checkDisabled'" class="ps-hint">
        {{ t('about.checkDisabled') }}
      </p>

      <p v-else-if="shown.kind === 'checkCancelled'" class="ps-hint">
        {{ t('about.checkCancelled') }}
      </p>

      <p v-else-if="shown.kind === 'upToDate'" class="ps-hint">
        {{ t('about.upToDate', { version: shown.version }) }}
      </p>

      <i18n-t
        v-else-if="shown.kind === 'installed'"
        keypath="about.installedLine"
        tag="p"
        class="about-result-line"
        scope="global"
      >
        <template #chip>
          <span class="chip about-chip-installed">{{ t('about.chipInstalled') }}</span>
        </template>
      </i18n-t>

      <template v-else>
        <p v-if="installing" class="ps-hint">{{ t('about.installingNote') }}</p>
        <p class="about-result-line">
          <span class="chip about-chip-update">{{
            t('about.chipUpdate', { version: shown.version })
          }}</span>
        </p>
        <ul v-if="changes.length > 0" class="about-changes">
          <li v-for="(line, index) in changes" :key="index">{{ line }}</li>
        </ul>
        <div class="about-install">
          <!-- The arms split honestly (T-507/D-447 reading 4): the
               sync gate is the STRUCTURAL disable (dead at open — a
               run cannot start while About stands) and stays native;
               the install flight is the announced rest. -->
          <button
            type="button"
            class="btn btn-primary"
            :class="{ 'btn-resting': installing }"
            :disabled="syncInstallLocked"
            :aria-disabled="installing || undefined"
            @click="startInstall()"
          >
            {{ installing ? t('about.installingButton') : t('about.installConfirm') }}
          </button>
          <p class="ps-hint">{{ t('about.installSyncHint') }}</p>
        </div>
      </template>
    </div>
  </div>

  <!-- The install confirmation (T-150's shared renderer, the card's own
       useDialog state): mounted only while open, stacked on top of About
       through BaseModal's registry. -->
  <ConfirmDialog v-if="confirm.open" :dialog="confirm" />
</template>
