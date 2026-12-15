<script lang="ts">
// The dialog's contract types (T-149): the payload the owner's
// show() carries and the form's submit values + the canonical 'close'.
// The contract is the wrapper's OWN (D-276's adoption map): the owner
// faces these types, never the renderer's canonical ones.
import type { ProjectOrigin } from '../../stores/projects/types'

export type ArchiveProjectPayload = {
  /** The project the dialog names — also the typed gate's target
   * (UI-010: the confirm stays disabled until the typed name matches
   * it). The exact string travels verbatim; the comparison itself is
   * the renderer's trimmed, fail-closed machinery. */
  readonly projectName: string
  /** The project's origin — a scan-found project's line gains the
   * exclusions clause (PRJ-017). OPTIONAL since T-177/D-360 reading 5:
   * `projects_list` then carried no `added_via`, so a live ask could
   * not pass it upfront (the seed prop's origin is demo data that must
   * not leak into a live ask); absent meant no clause, the origin read
   * being the recorded follow-up. SINCE T-463 the ask reads its own
   * origin: the served id rides `projectId`, the dialog fetches
   * `project_get` on mount, and the settled answer's `added_via`
   * (`narrowOrigin(answer.added_via)`, the §6.2 vocabulary) states
   * (or refutes) the clause. `projects_list` has served the flattened
   * `ProjectDto` (`added_via` included) since T-632/D-627, yet the
   * live ask still omits this member (it passes `projectName` and
   * `projectId` alone). The member stays optional for the seed world
   * (the showcase, the dialog spec's payloads): with no `projectId` no
   * read runs and it is the only origin; while the read has not
   * spoken it is the fallback, the wire's settled word being final. */
  readonly origin?: ProjectOrigin
  /**
   * The served project id (T-463) — the address of the ask's own
   * origin read (`project_get`, D-293's per-entity prefill read,
   * built for the settings modal whose caller wiring is still a
   * recorded follow-up — D-304 reading 6). The live ask (the matrix
   * header's Archive action) always carries it; the seed world omits
   * it — no id, no read (the demo data never touches the wire),
   * exactly the header's inert-unfed posture. Absent keeps this
   * dialog pure-payload.
   */
  readonly projectId?: string
}
export type ArchiveProjectResult = 'cancel' | 'archive' | 'close'
</script>

<script setup lang="ts">
// The archive confirmation (T-165, PRJ-013…018, UI-010, NFR-021): the
// mock-up's #archive-dialog (docs/prototype/index.html 3140–3155),
// converted from the inert skeleton (T-366) onto the shared renderer
// (T-150's ConfirmDialog, D-276). The wrapper keeps its owner-facing
// Dialog contract and composes its catalog strings into the payload:
// the explanation line states the spec's facts — the folder is not
// touched, assignments are kept, the project leaves the syncs; a
// scan-found project's path goes to the exclusions (PRJ-017); the way
// back through "Archived projects" — one composed line, rendered by
// the renderer's string arm (the mock-up's <p class="modal-text">;
// the #message slot stays unused — no block content here). The
// name-confirmation arm arrives through the payload: confirmName is
// the project's name, so the disabled-until-match gate, the
// fail-closed empty target, the trimmed comparison and the Enter-in-
// the-field confirm are the renderer's own machinery (D-276's
// recorded semantics) — none of it is re-implemented here. The domain
// result maps onto the canonical arms at the same seam: hide(confirm)
// resolves the owner's 'archive'; cancel/close pass through.
//
// THE ORIGIN PREFILL (T-463, the D-360 reading-5 follow-up closed):
// the payload carries only the address (`projectId`) and the dialog
// reads its own origin on mount — the FilePreviewDialog posture (the
// window is mount-on-demand, so one fetch per opening and there is no
// overlapping-read hazard to token-guard). The clause is additive
// honesty, never a gate: while the read is in flight the line renders
// without it (no loading surface — the milliseconds-range contract,
// FilePreviewDialog's recorded posture), a settled `scan` answer
// appends it, a `manual` answer leaves the line as it was, and ANY
// refusal (a §7.10 envelope or a wiring bug alike) simply never shows
// the clause — this ask owns no error region, the ask stays fully
// alive (the ТЗ's "отказ — ask работает"; the header's quiet posture,
// D-360 reading 4). Once the read has SPOKEN its word is final — the
// settled answer corrects the payload's seed origin (the stored row
// is the truth; the opener's claim is demo data) and a settled
// non-member, like a refusal, withdraws a seed clause rather than
// resurrecting it. A drifted `added_via` literal (outside the §6.2
// vocabulary) narrows to null — a wire lie must not render as a
// clause. The settle edits the composed copy IN PLACE (the stable
// payload below): the line re-renders while the typed-name gate's
// state — the user's typed text included — stays untouched (the
// round-1 P1-1 posture). A late answer after the ask closed lands in
// dead refs and is inert (one read per mount — nothing to guard).
//
// The store's archive ACTION is deliberately not wired here: the
// consumer card landed (T-177/D-360) — the matrix header translates
// this dialog's 'archive' result through its `header.archive` action
// into `store.archiveProject`; this window never calls the store.
import { computed, onMounted, reactive, ref, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import ConfirmDialog from '../ui/ConfirmDialog.vue'
import type { ConfirmPayload, ConfirmResult } from '../ui/ConfirmDialog.vue'
import type { Dialog } from '../ui/useDialog'
import { ipc } from '../../ipc'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: Dialog<ArchiveProjectPayload, ArchiveProjectResult>
}>()

const { t } = useI18n()

/** The window's payload (the dialog is mounted only while open). */
const payload = computed((): ArchiveProjectPayload => {
  const value = props.dialog.payload
  if (value === null) throw new Error('ArchiveProjectDialog mounted while not open')
  return value
})

// --- The origin read (T-463) ---------------------------------------------

/** The §6.2 `added_via` vocabulary (the stored spelling), narrowed —
 * the settings-facts mapper's honesty rule at ask scale: the clause
 * reads the member, a drifted literal narrows to null and renders
 * nothing. */
const ORIGIN_MEMBERS: readonly ProjectOrigin[] = ['manual', 'scan']
const narrowOrigin = (raw: string): ProjectOrigin | null =>
  ORIGIN_MEMBERS.find((member) => member === raw) ?? null

/** The wire's origin, null until the read settles a vocabulary
 * member (and null forever on a refusal — the clause never renders
 * from a failed read). */
const wireOrigin = ref<ProjectOrigin | null>(null)

/** Whether the ask's own read has SPOKEN — settled (member or drift)
 * or refused. Until then the payload's seed origin rules (the
 * pre-T-463 behavior); once spoken, the wire's word is final — a
 * settled `manual`, a drifted literal or a refusal withdraws the
 * clause, and the seed origin can never resurrect it after the
 * answer. */
const wireSpoken = ref(false)

onMounted(() => {
  const projectId = payload.value.projectId
  if (projectId === undefined) return
  // eslint-disable-next-line no-restricted-syntax -- the owned .catch keeps the ask alive on any refusal (the D-435/D-464 exception class), not a bare discard
  void ipc.commands
    .projectGet(projectId)
    .then((answer) => {
      wireSpoken.value = true
      wireOrigin.value = narrowOrigin(answer.added_via)
    })
    .catch(() => {
      // The ask owns no error region: a refused read — envelope or
      // wiring bug — leaves the line without the clause and the ask
      // fully alive (the quiet posture, D-360 reading 4).
      wireSpoken.value = true
      wireOrigin.value = null
    })
})

/** The explanation line: intro + the scan clause + the way back —
 * composed from catalog keys like the demo composes it (app.js
 * ~3280). The clause's origin: the payload's seed origin while the
 * read has not spoken (and when no id rode the payload at all — the
 * seed world's inert arm), the settled wire answer after that — the
 * stored truth wins and its "not a member" word is final. */
const message = computed(() => {
  const intro = t('projects.archive.intro', { name: payload.value.projectName })
  const origin = wireSpoken.value ? wireOrigin.value : payload.value.origin
  const scanClause = origin === 'scan' ? t('projects.archive.scanSuffix') : ''
  return intro + scanClause + t('projects.archive.wayBack')
})

/**
 * The renderer's payload — ONE stable object for this mount, its
 * fields updated in place by the watcher below. The stability is the
 * contract's load-bearing half (the round-1 P1-1): the renderer's
 * reset watcher keys on the payload IDENTITY ("a fresh question
 * restarts the gate", ConfirmDialog's recorded semantics), and a
 * computed here would hand it a fresh object the moment the origin
 * read lands — wiping a name the user had already typed into the
 * destructive-action gate and re-disabling the confirm mid-ask. With
 * the stable object the settling clause edits `message` in place:
 * the line re-renders (the renderer reads the fields reactively)
 * while the gate's state — the typed text included — stays exactly
 * as the user left it.
 */
const confirmPayload = reactive({
  title: '',
  message: '',
  confirmLabel: '',
  cancelLabel: '',
  tone: 'danger' as const,
  confirmName: '',
  nameLabel: '',
})

watchEffect(() => {
  confirmPayload.title = t('projects.archive.title')
  confirmPayload.message = message.value
  confirmPayload.confirmLabel = t('projects.archive.confirm')
  confirmPayload.cancelLabel = t('projects.archive.cancel')
  confirmPayload.tone = 'danger'
  confirmPayload.confirmName = payload.value.projectName
  confirmPayload.nameLabel = t('projects.archive.inputLabel')
})

/**
 * The owner's dialog object viewed as the renderer's Dialog: the
 * getters project the owner state through the stable payload, hide()
 * is the result translation. `show` throws — the OWNER drives show()
 * (T-149); the renderer only reads and hides. The payload's stable
 * identity means the renderer's reset watcher never fires from this
 * ask's own composition — not on the origin read's settle (the
 * P1-1 posture above), and not on a live re-show with a DIFFERENT
 * owner payload either (the fields update in place instead; the
 * re-show has no live caller — the owners mount-on-demand, so every
 * opening is a fresh mount — and the identical-object re-show stays
 * the D-276 recorded ownerless case).
 */
const confirmDialog: Dialog<ConfirmPayload, ConfirmResult> = {
  get open() {
    return props.dialog.open
  },
  get payload() {
    return confirmPayload
  },
  get result(): ConfirmResult | null {
    const result = props.dialog.result
    // null (open / never closed) stays null — projecting it onto
    // 'close' would conflate "not closed yet" with Esc (round 1,
    // P2-1); the domain arms map, cancel/close pass through verbatim.
    if (result === null) return null
    return result === 'archive' ? 'confirm' : result
  },
  show(): void {
    throw new Error('ArchiveProjectDialog: the owner drives show()')
  },
  hide(result: ConfirmResult): void {
    if (result === 'confirm') props.dialog.hide('archive')
    else props.dialog.hide(result)
  },
}
</script>

<template>
  <!-- T-549/D-485: anchor at the document root — WebKitGTK's aria-modal
       pruning drops a top-layer dialog whose DOM anchor sits inside the
       grid's subtree (the live-desktop walk; app-level anchors expose). -->
  <Teleport to="body">
    <ConfirmDialog :dialog="confirmDialog" />
  </Teleport>
</template>
