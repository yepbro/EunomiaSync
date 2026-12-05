<script setup lang="ts">
// The Markdown warnings block (D-15, §7.3 LIB-002/009…016): the
// editor Preview's warning list — "Markdown warnings (for example, an
// unclosed code block) that do not block saving". The warnings are
// pure data for the Preview UI: they never block saving (nothing in
// the save path reads them) and this component renders no affordance
// that could suggest otherwise — a plain list next to the preview
// body, with the mock-up's "No Markdown warnings." hint when the
// text is clean.
//
// The kind wording keys off the wire taxonomy (a closed set — today
// the one kind the spec names); a future warning kind fails
// `vue-tsc` on the `Record<WarningKind, CatalogKey>` map loudly
// instead of silently rendering a missing key (D-265 reading 4).
// The wire type is DERIVED through the IPC facade (D-003: components
// never import the generated bindings; src/ipc/** is a frozen zone,
// so no facade re-export line was added — the derivation IS the real
// wire type by construction, zero drift).
//
// The announcement follows the house T-152 split (D-259): ONE
// persistent visually-hidden live region, in the accessibility tree
// whenever the Preview panel is open (the panel is display:none
// while Edit is active), its message appearing when warnings exist
// and changing only on user-triggered panel refreshes (tab switches,
// variant selection — typing lives in the Edit panel), so the
// re-announce per keystroke that shaped D-259's static-message
// reading does not arise; the visible list carries no live role.
//
// The block's visible text — the field label, each warning li's
// line and the clean-text hint — carries the D-492 parity pair
// (T-577 the li texts and the hint, T-579 the label — the D-509
// residual): the WebKitGTK a11y bridge exposes bare block text as
// empty nodes (D-485 fact 3), so each names itself through a
// visually-hidden span whose visible twin is aria-hidden — a
// healthy engine reads each once. The composed li line single-sources
// through warningText() so the twins cannot drift. The count live
// region keeps its D-259 form untouched: fully hidden already, it
// takes no pair.
import { useI18n } from 'vue-i18n'
import { ipc } from '../../ipc'
import type { CatalogKey } from '../../i18n'

/** The markdown_preview payload — the real wire type via the facade. */
type PreviewPayload = Awaited<ReturnType<typeof ipc.commands.markdownPreview>>
/** One wire warning item. */
type WarningItem = PreviewPayload['warnings'][number]
/** The closed wire taxonomy of warning kinds. */
type WarningKind = WarningItem['kind']

defineProps<{
  /** The backend's warnings (D-15), in source order; empty for clean text. */
  readonly warnings: readonly WarningItem[]
}>()

const { t } = useI18n()

/** The kind → locale-key map: exhaustive over the wire taxonomy. */
const kindKeys: Record<WarningKind, CatalogKey> = {
  unclosed_code_fence: 'library.editor.warningUnclosedCodeFence',
}

/** One warning's full line — single-sourced for the parity pair's
 * twins so they cannot drift (D-506's composed-row rule). */
const warningText = (warning: WarningItem): string =>
  t(kindKeys[warning.kind], { line: warning.line })
</script>

<template>
  <div class="ie-warnings">
    <span class="field-label">
      <span class="visually-hidden">{{ t('library.editor.warningsLabel') }}</span>
      <span aria-hidden="true">{{ t('library.editor.warningsLabel') }}</span>
    </span>
    <!-- The label/li/hint parity pairs (D-492, T-577/T-579): the
         visually-hidden span carries the block's full text, the
         visible twin is aria-hidden so a healthy engine reads it
         once. -->
    <ul class="ie-warnings-list" :hidden="warnings.length === 0">
      <li v-for="(warning, index) in warnings" :key="`${warning.kind}:${warning.line}:${index}`">
        <span class="visually-hidden">{{ warningText(warning) }}</span>
        <span aria-hidden="true">{{ warningText(warning) }}</span>
      </li>
    </ul>
    <p class="ps-hint" :hidden="warnings.length !== 0">
      <span class="visually-hidden">{{ t('library.editor.noWarnings') }}</span>
      <span aria-hidden="true">{{ t('library.editor.noWarnings') }}</span>
    </p>
    <p class="visually-hidden" aria-live="polite">
      {{
        warnings.length === 0
          ? ''
          : t('library.editor.warningsCount', { count: warnings.length }, warnings.length)
      }}
    </p>
  </div>
</template>
