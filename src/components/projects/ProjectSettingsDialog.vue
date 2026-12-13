<script setup lang="ts">
// The project settings window (T-160, PRJ-008/009/011/021, §6.9,
// UI-002): the mock-up's #project-settings-dialog (docs/prototype/
// index.html 2874–3126) on the T-149 dialog contract — BaseModal
// (size lg) driven by the owner's Dialog object ('projects.settings').
// The two tabs are ARIA tabs with roving focus and activation
// following focus (Left/Right toggle, Home/End jump — the skeleton
// shipped click-switching only, stranding the keyboard); the panels
// compose the General fields
// (SettingsGeneralTab) + the sync-settings section (SettingsSchemeTab)
// and the Backups copies table (SettingsBackupsTab).
//
// This card's behavior (the skeleton was inert):
//
// - The DRAFT: one `reactive` SettingsDraft seeded from the opening
//   payload's facts (./settings-facts draftOf) — every opening is a
//   fresh mount (the T-149 mount-on-demand), so the draft never
//   outlives the window. The tabs bind it through defineModels; the
//   window owns it and nothing else mutates it.
//
// - VALIDATION (§6.9): the live verdicts are computeds over the
//   ./settings-facts validators — the backend's own arms as client
//   gates (name 1–100 after the Rust-class trim, no NUL; label 1–6
//   visible characters; description ≤ 1000 after the silent NUL
//   strip). The §6.9 numbers are the ./settings-facts constants
//   (NAME_LIMIT/LABEL_LIMIT/DESCRIPTION_LIMIT — the limit is the
//   constant, not a second spelling, D-590; the backend's private
//   Rust twins are pinned equal by settings-facts.spec.ts). An
//   invalid field shows its message at the field
//   (aria-invalid + aria-describedby) and BLOCKS the save; the backend
//   remains the authority — its `E_VALIDATION` envelope renders in
//   BaseModal's error region (T-149 point 3, UI-011).
//
// - THE DUPLICATE-NAME WARNING (§6.9 "duplicates are allowed with a
//   warning"; D-201 point 2: saved, never refused): a live computed
//   against the OTHER projects store columns' names, case-folded over
//   the trimmed forms (./settings-facts sameProjectName). It warns and
//   never blocks. The columns are the store's view-models (T-153's
//   cross-store read; production loads them where the app does — an
//   empty store warns nothing).
//
// - THE SAVE: `project_update` as ONE patch — the whole modal,
//   id-addressed (D-201: the `ProjectUpdatePatch` DTO, all fields
//   present; the extra-file options as their §6.5 enabled+position
//   pairs). The
//   buttons are type="button" DELIBERATELY: the save is async and the
//   window must stay open until the command settles (and stay open on
//   a validation block) — a method="dialog" submit would close it
//   natively before the answer. Cancel hides with 'cancel'; Esc
//   remains BaseModal's canonical 'close'. The result union is
//   unchanged.
//
// - ENTER SAVES (PRJ-008; LIB-002's "Enter in a text field saves"
//   wording): one form-level keydown filters the target — a one-line
//   text input. The description's textarea keeps its newlines; the
//   radios/selects/checkboxes keep theirs.
//
// - AFTER A SUCCESSFUL SAVE: the columns re-read through the projects
//   store's own load() — D-201 point 7: PRJ-008's "saving updates the
//   column header right away" is the UI re-reading `projects_list`,
//   not a watch fact — and the window closes with 'save'. A failed
//   read keeps the store's last-good posture (never this window's
//   error). The save's `saving` flag rests the buttons announced
//   (rule 7's cheap guard against a double send; the announced
//   `aria-disabled` rest per T-507/D-447 — no native disable).
//
// - OUT OF THIS CARD'S SCOPE, deliberately: the Archive button stays
//   inert — T-165 landed the archive DIALOG, the consumer card that
//   opens it owns the call site and the store call. The Backups tab
//   reads its own page through the paged `backups_list` since T-164
//   (D-308: the tab fetches its own facts, the dialog hands it the
//   opened project's id); the per-row save flow (BKP-012) is still a
//   later card's — the button is inert. The read for an ARBITRARY
//   project's settings EXISTS on the wire since T-382 (`project_get`,
//   D-293); what still waits is its CALLER — the column-header
//   pencil's payload construction, whose call site sits in the matrix
//   header / App.vue (the consumer wiring is D-304 reading 6's
//   recorded follow-up) — so the added-flow opener (App.vue,
//   ./settings-facts) and the DEV showcase build today's payloads.
//   The payload carries the facts only: the former `backups` field
//   is dropped (D-308 reading 8's recorded follow-up) — the window
//   stopped reading it when the tab took over its own page (T-164,
//   above).
import { computed, reactive, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '../ui/BaseModal.vue'
import { toResult } from '../ui/useDialog'
import type { AppDialogOf, AppDialogs } from '../ui/app-dialogs'
import { asAppErrorWire, ipc, type AppErrorWire } from '../../ipc'
import { useProjectsStore } from '../../stores/projects/store'
import SettingsGeneralTab from './SettingsGeneralTab.vue'
import SettingsSchemeTab from './SettingsSchemeTab.vue'
import SettingsBackupsTab from './SettingsBackupsTab.vue'
import {
  draftOf,
  sameProjectName,
  validateSettingsDescription,
  validateSettingsLabel,
  validateSettingsName,
  type SchemeFieldsValue,
} from './settings-facts'
import { fireAndForget } from '../../lib/fire-and-forget'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: AppDialogOf<'projects.settings'>
}>()

const { t } = useI18n()

const store = useProjectsStore()

const titleId = useId()
const generalTabId = useId()
const backupsTabId = useId()
const generalPanelId = useId()
const backupsPanelId = useId()

/** The window's payload (the dialog is mounted only while open). */
const payload = computed((): AppDialogs['projects.settings']['payload'] => {
  const value = props.dialog.payload
  if (value === null) throw new Error('ProjectSettingsDialog mounted while not open')
  return value
})

/** The facts the fields show and the read-only rows render. */
const facts = computed(() => payload.value.project)

/**
 * The form's draft — seeded once per opening from the payload's facts;
 * the tabs bind their models into it, the save reads it. (The guarded
 * read is the setup-time one: the dialog mounted while closed is the
 * same loud wiring-bug posture the payload computed names.)
 */
const openingPayload = props.dialog.payload
if (openingPayload === null) {
  throw new Error('ProjectSettingsDialog mounted while not open')
}
const draft = reactive(draftOf(openingPayload.project))

/** Which panel is open; General is the mock-up's initial tab. */
const activeTab = ref<'general' | 'backups'>('general')

/**
 * The ARIA tabs pattern's roving focus (the tablist's keyboard
 * contract): Left/Right move between the two tabs, Home/End jump to
 * the ends, activation follows focus (the automatic-activation form —
 * two tabs, one panel pair). The inactive tab stays `tabindex="-1"`
 * per the pattern; WITHOUT this handler that would strand keyboard
 * users on the first tab, which is why the roving is part of this
 * card (the skeleton called it a later card's — the consequence is
 * WCAG 2.1.1 on the Backups tab, not a nicety).
 */
function onTablistKeydown(event: KeyboardEvent): void {
  const target = event.target
  if (!(target instanceof HTMLElement)) return
  const current =
    target.id === generalTabId ? 'general' : target.id === backupsTabId ? 'backups' : null
  if (current === null) return
  let next: ('general' | 'backups') | null = null
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    next = current === 'general' ? 'backups' : 'general'
  } else if (event.key === 'Home') {
    next = 'general'
  } else if (event.key === 'End') {
    next = 'backups'
  }
  if (next === null) return
  event.preventDefault()
  activeTab.value = next
  // Activation follows focus; the ids are the tabs' own (useId), and
  // the dialog is open and mounted when its tablist can receive keys.
  document.getElementById(next === 'general' ? generalTabId : backupsTabId)?.focus()
}

// --- The live §6.9 verdicts (the errors render at the fields) ---------------

const nameError = computed(() => validateSettingsName(draft.name))
const labelError = computed(() => validateSettingsLabel(draft.label))
const descriptionError = computed(() => validateSettingsDescription(draft.description))

/** Any invalid field blocks the save (the §6.9 gate; the acceptance's
 * "an invalid field is not saved"). */
const hasErrors = computed(
  () => nameError.value !== null || labelError.value !== null || descriptionError.value !== null,
)

/**
 * The duplicate-name warning (§6.9; D-201 point 2 — saved, not
 * refused): the drafted name against the OTHER store columns, live,
 * case-folded over the trimmed forms. Never blocks, never sets
 * aria-invalid; null renders nothing.
 */
const nameWarning = computed(() => {
  const other = store.columns.find(
    (column) => column.id !== facts.value.id && sameProjectName(column.name, draft.name),
  )
  return other === undefined ? null : t('projects.settings.nameDuplicate', { name: other.name })
})

/**
 * The scheme block's value (T-161, the M3 contract): the six
 * sync-settings fields as ONE object — a computed view over the draft
 * that folds SchemeFields' emitted object straight back in
 * (D-304 reading 1). The component never mutates the passed value, so
 * the get may build a fresh slice per read.
 */
const schemeValue = computed<SchemeFieldsValue>({
  get: () => ({
    scheme: draft.scheme,
    baseFile: draft.baseFile,
    extraLocal: draft.extraLocal,
    extraLocalPos: draft.extraLocalPos,
    extraProject: draft.extraProject,
    extraProjectPos: draft.extraProjectPos,
  }),
  set: (value) => Object.assign(draft, value),
})

// --- The save flow ----------------------------------------------------------

/** The last refused save's §7.10 envelope; null renders nothing.
 * Cleared by the next save attempt (the Archived window's posture). */
const saveError = ref<AppErrorWire | null>(null)

/** A save is in flight — the Save and Cancel buttons rest announced
 * (T-507/D-447: no native disable, focusability survives the flip). */
const saving = ref(false)

/**
 * The Cancel button's close path (T-507/D-447): the button rests
 * announced while a save is out — the control keeps focusability, so
 * THIS handler is the block the `aria-disabled` attribute cannot
 * carry (rule 7's one guarded region; the attribute only announces).
 */
function closeFromCancel(): void {
  if (saving.value) return
  props.dialog.hide('cancel')
}

/**
 * Saves the whole modal as one `project_update` patch. An invalid
 * draft refuses before anything leaves (the §6.9 gate); a wire
 * refusal renders its envelope in the error region and keeps the
 * window open (the user edits and retries); a rejection that is not
 * the envelope marks nothing (the store's quiet posture — a wiring
 * bug, not a presentable error). A successful save re-reads the
 * columns (the header refresh, D-201 point 7) and closes with 'save'.
 *
 * The `saving` guard protects the WHOLE region (rule 7): it rests the
 * Save button AND blocks Esc (the beforeClose prop) and Cancel across
 * the command AND the post-save columns re-read — `projects_list`
 * probes every folder over live I/O, so the read is seconds, not
 * microseconds, and a second save landing after `hide('save')` would
 * render nowhere. The flag drops only after the window is closed (or
 * the save refused); a window closed under the flag is left closed
 * (the stale-tail check below) with the write already committed.
 */
async function save(): Promise<void> {
  // An attempt — any attempt, a validation-blocked one included —
  // replaces the previous refusal (the region leads until the next
  // ask; a blocked click IS an ask).
  saveError.value = null
  if (saving.value || hasErrors.value) return
  saving.value = true
  try {
    try {
      await ipc.commands.projectUpdate(facts.value.id, {
        name: draft.name,
        label: draft.label,
        color: draft.color,
        description: draft.description,
        scheme: draft.scheme,
        base_name: draft.baseFile,
        extra_local: { enabled: draft.extraLocal, position: draft.extraLocalPos },
        extra_project: { enabled: draft.extraProject, position: draft.extraProjectPos },
      })
    } catch (caught: unknown) {
      saveError.value = asAppErrorWire(caught)
      return
    }
    await store.load()
    // A close path outside this window's controls (an owner racing a
    // hide() in) would already have resolved the dialog — the write is
    // committed and the columns re-read either way; the result stays
    // whatever the closer recorded, and this stale tail just stops.
    if (!props.dialog.open) return
    props.dialog.hide('save')
  } finally {
    saving.value = false
  }
}

/**
 * Enter in a one-line TEXT field saves (PRJ-008; the LIB-002 wording).
 * The form-level keydown sees bubbled events and filters the target:
 * the description's textarea keeps its newlines, and the radios,
 * selects and checkboxes keep Enter to themselves.
 */
function onFormKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter') return
  const target = event.target
  if (!(target instanceof HTMLInputElement) || target.type !== 'text') return
  event.preventDefault()
  fireAndForget(save())
}

/** The close event's raw result mapped onto the typed union (Esc →
 * 'close'; Save/Cancel close through hide() with their own results). */
const onClose = (raw: string): void => {
  props.dialog.hide(toResult<'save' | 'cancel' | 'close'>(raw))
}
</script>

<template>
  <BaseModal
    :open="props.dialog.open"
    size="lg"
    :labelled-by="titleId"
    :error="saveError"
    :before-close="() => !saving"
    @close="onClose"
  >
    <form method="dialog" novalidate @keydown="onFormKeydown">
      <h2 :id="titleId">{{ t('projects.settings.title') }}</h2>

      <div
        class="ps-tabs"
        role="tablist"
        :aria-label="t('projects.settings.tabsLabel')"
        @keydown="onTablistKeydown"
      >
        <button
          :id="generalTabId"
          type="button"
          class="ps-tab"
          role="tab"
          :aria-selected="activeTab === 'general'"
          :aria-controls="generalPanelId"
          :tabindex="activeTab === 'general' ? 0 : -1"
          @click="activeTab = 'general'"
        >
          {{ t('projects.settings.tabGeneral') }}
        </button>
        <button
          :id="backupsTabId"
          type="button"
          class="ps-tab"
          role="tab"
          :aria-selected="activeTab === 'backups'"
          :aria-controls="backupsPanelId"
          :tabindex="activeTab === 'backups' ? 0 : -1"
          @click="activeTab = 'backups'"
        >
          {{ t('projects.settings.tabBackups') }}
        </button>
      </div>

      <div class="ps-body">
        <div
          :id="generalPanelId"
          class="ps-panel"
          role="tabpanel"
          :aria-labelledby="generalTabId"
          :hidden="activeTab !== 'general'"
        >
          <SettingsGeneralTab
            v-model:name="draft.name"
            v-model:label="draft.label"
            v-model:color="draft.color"
            v-model:description="draft.description"
            :facts="facts"
            :name-error="nameError"
            :label-error="labelError"
            :description-error="descriptionError"
            :name-warning="nameWarning"
          />
          <SettingsSchemeTab v-model="schemeValue" />
        </div>
        <div
          :id="backupsPanelId"
          class="ps-panel"
          role="tabpanel"
          :aria-labelledby="backupsTabId"
          :hidden="activeTab !== 'backups'"
        >
          <SettingsBackupsTab :project-id="facts.id" />
        </div>
      </div>

      <div class="ps-danger">
        <button type="button" class="btn btn-danger">
          {{ t('projects.settings.archiveBtn') }}
        </button>
        <p class="ps-hint">{{ t('projects.settings.archiveHint') }}</p>
      </div>

      <div class="modal-actions">
        <!-- Both buttons leave the native submit path: the save is
             async and must keep the window open until the command
             settles (and on a validation block) — see the script's
             save-flow note. Cancel also rests while a save is in
             flight (the whole save region is one guarded region, rule
             7; Esc is held by the beforeClose prop), so the window
             cannot resolve 'cancel' under a write — the announced
             rest (T-507/D-447, the D-437 idiom): the handlers' own
             guards block, the focusable element is the same element
             before, during and after the send. -->
        <button
          type="button"
          class="btn btn-ghost"
          :class="{ 'btn-resting': saving }"
          :aria-disabled="saving || undefined"
          @click="closeFromCancel"
        >
          {{ t('projects.settings.cancel') }}
        </button>
        <button
          type="button"
          class="btn btn-primary"
          :class="{ 'btn-resting': saving }"
          :aria-disabled="saving || undefined"
          @click="save"
        >
          {{ t('projects.settings.save') }}
        </button>
      </div>
    </form>
  </BaseModal>
</template>
