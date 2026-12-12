<script setup lang="ts">
// The file preview dialog (T-359, MAIN-033, UI-002): the mock-up's
// #file-preview-dialog (docs/prototype/index.html 3127–3139) on the
// T-149 dialog contract — BaseModal (size lg) driven by the owner's
// Dialog object (the app-level registry's 'projects.preview' kind;
// both header entry points open it — the file-preview icon and the
// "⋮" menu's first item, D-203). The window is SELF-CONTAINED (the
// ExcludedPathsDialog/AboutDialog posture, D-310 reading 1): the
// payload carries only the project id — the address — and the window
// reads its own facts on mount, one fetch per opening (the dialog is
// mount-on-demand, T-149; a single read, so the ExcludedPathsDialog's
// re-read token guard has nothing to guard here).
//
// The body is the REAL pipeline (the card's M2 ruling: no dialog-side
// block renderer): `project_build_preview` answers the next sync's
// managed content and the target path (D-240), `markdown_preview`
// renders that text into the sanitized HTML + the D-15 warnings, and
// MarkdownPreview (T-190) — the ONE v-html surface in src/ — renders
// the answer verbatim. The mock-up's single `fp-body ie-preview` div
// is served by MarkdownPreview's own `.ie-preview` root: a wrapper
// div would double-frame the box, and a second v-html (rendering the
// build text here) is forbidden by the confinement pin
// (MarkdownPreview.spec.ts's source scan) — the D-entry of T-359
// records the demo-class deviation.
//
// The claims never overlap (the ExcludedPathsDialog discipline):
// before the wire has spoken nothing renders below the title (the
// contract puts the render in the milliseconds range — no loading
// surface, the EditorTextTabs shape); a refused read leaves the body
// empty and the error region speaking — the FACT of the failure is
// recorded whatever the rejection was (loadFailed, the D-308
// envelope split), while only an ENVELOPE rejection also renders
// there (asAppErrorWire returns null for a rejection that fails the
// guard — the facade's "wiring bug" class — and the body must claim
// nothing rather than fall through to a lie of a success); a settled
// SUCCESS renders the path, and then the note (a column with no
// assignments — the build text is empty, D-240's "empty text, path
// still answered") INSTEAD OF an empty document (MAIN-033), or the
// rendered content. The warnings show: the build text is composed
// from the library's user-authored texts (unlike the help corpus,
// D-306 reading 4), so a D-15 warning is reader-adjacent fact — the
// editor Preview tab's own posture for the same texts.
import { computed, onMounted, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '../ui/BaseModal.vue'
import MarkdownPreview from '../ui/MarkdownPreview.vue'
import { toResult } from '../ui/useDialog'
import type { AppDialogOf } from '../ui/app-dialogs'
import { asAppErrorWire, ipc, type AppErrorWire } from '../../ipc'

/** The markdown_preview payload — the real wire type via the facade. */
type PreviewPayload = Awaited<ReturnType<typeof ipc.commands.markdownPreview>>

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: AppDialogOf<'projects.preview'>
}>()

const { t } = useI18n()

const titleId = useId()

/** The window's payload (the dialog is mounted only while open). */
const payload = computed(() => {
  const value = props.dialog.payload
  if (value === null) throw new Error('FilePreviewDialog mounted while not open')
  return value
})

// --- The one fetch (the D-308 envelope split) ---------------------------

/** The target path (the wire's own §9.4 spelling, D-240) — null until
 * the read settles. */
const targetPath = ref<string | null>(null)
/** The build text as served (the emptiness IS the empty-column fact —
 * MAIN-033's note arm reads it, never the rendered html). */
const buildText = ref<string | null>(null)
/** The markdown_preview answer over that text. */
const rendered = ref<PreviewPayload | null>(null)
/** The flow's one error surface (UI-011): the read's §7.10 envelope,
 * rendered by BaseModal's error region. Only an ENVELOPE rejection
 * lands here — `asAppErrorWire` returns null for a rejection that
 * fails the guard (the facade's wiring-bug class), so this staying
 * null does NOT mean the read succeeded. */
const error = ref<AppErrorWire | null>(null)
/** The read FAILED — set whatever the rejection was: the success
 * claims never render over a failed read (the loadFailed split —
 * the sibling's own shape and pin). */
const loadFailed = ref(false)
/** The wire has spoken (either arm) — no claim renders before it
 * (the D-303 P3-2 gate). */
const settled = ref(false)

onMounted(async () => {
  try {
    const build = await ipc.commands.projectBuildPreview(payload.value.projectId)
    // The MAIN-033 surface rides the D-558 seam: the build text is a
    // store-composed aggregate (each field capped at save time), so it
    // renders through `build_preview` — exempt from the §6.9 IPC cap
    // that gates arbitrary user text.
    const preview = await ipc.commands.markdownPreview(build.text, 'build_preview')
    targetPath.value = build.target_path
    buildText.value = build.text
    rendered.value = preview
    error.value = null
  } catch (caught: unknown) {
    // The FACT of the failure is recorded whatever the rejection was
    // (the empty/success claims must not render over a failed read);
    // only the PRESENTATION is envelope-gated (the quiet posture).
    loadFailed.value = true
    error.value = asAppErrorWire(caught)
  } finally {
    settled.value = true
  }
})

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => props.dialog.hide(toResult<'close'>(raw))
</script>

<template>
  <BaseModal
    :open="props.dialog.open"
    size="lg"
    :labelled-by="titleId"
    :error="error"
    @close="onClose"
  >
    <form method="dialog" novalidate>
      <h2 :id="titleId">{{ t('projects.preview.title') }}</h2>
      <!-- The gate is the FACT (loadFailed), not the presentation:
           a non-envelope rejection renders nothing rather than an
           empty success (the P1-1 split). -->
      <template v-if="settled && !loadFailed">
        <!-- The target path, monospace (MAIN-033; .fp-path in
             file-preview.css). -->
        <p class="fp-path">{{ targetPath }}</p>
        <!-- MAIN-033: a column with no assignments shows the note
             instead of an empty document. -->
        <p v-if="buildText === ''" class="fp-note">
          {{ t('projects.preview.emptyNote') }}
        </p>
        <!-- The render is markdown_preview's OWN answer through the
             ONE v-html surface (SEC-005; the M2 ruling — no
             dialog-side block renderer). The warnings are the D-15
             non-blocking set, shown for the same reason the editor's
             Preview tab shows them. `rendered === null` here is the
             impossible arm (the settled-success gate above implies
             it) — it renders nothing rather than an empty box. -->
        <MarkdownPreview
          v-else-if="rendered !== null"
          :html="rendered.html"
          :warnings="rendered.warnings"
        />
      </template>
      <div class="modal-actions">
        <button value="close" class="btn btn-primary">{{ t('projects.preview.close') }}</button>
      </div>
    </form>
  </BaseModal>
</template>
