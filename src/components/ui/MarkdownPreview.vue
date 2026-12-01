<script setup lang="ts">
// The Markdown preview's render surface (D-15, SEC-005, §7.3
// LIB-002/009…016): the sanitized preview HTML plus the non-blocking
// warnings, one composite the editor's Preview tab (and, per the
// card's consumer list, the later file-preview T-359 and help-article
// T-214…218 surfaces) feeds.
//
// THE SEC-005 BOUNDARY AND THE OWNER RULING OF 2026-11-26: the HTML
// arrives ALREADY SANITIZED from Rust (`markdown_preview` —
// pulldown-cmark's render with every raw-HTML fragment escaped into
// visible text and no resource-loading element anywhere) and is
// rendered VERBATIM — the frontend never sanitizes, adds no class
// and no wrapper inside it. This component is therefore the ONLY
// place in src/ where backend HTML enters the DOM through `v-html`;
// the `vue/no-v-html` suppression below is this file's alone, and
// the confinement is pinned by MarkdownPreview.spec.ts's source
// scan (both directions falsifiable: a second v-html attribute
// anywhere in src/ reddens it, and so does removing this one —
// D-265 reading 2).
// The markdown styling of the rendered elements is the shared
// `.ie-preview` ruleset (instruction-editor.css); the file-preview
// window (T-359) renders this same root as its body (the mock-up's
// `fp-body` twin class retired with its block renderer — the T-359
// D-entry).
//
// The wire type is DERIVED through the IPC facade (D-003: components
// never import the generated bindings; src/ipc/** is a frozen zone,
// so no facade re-export line was added — the derivation IS the real
// wire type by construction, zero drift).
import { ipc } from '../../ipc'
import MarkdownWarnings from './MarkdownWarnings.vue'

/** The markdown_preview payload — the real wire type via the facade. */
type PreviewPayload = Awaited<ReturnType<typeof ipc.commands.markdownPreview>>

withDefaults(
  defineProps<{
    /** The sanitized HTML (SEC-005) from the backend, rendered verbatim. */
    readonly html: string
    /** D-15's non-blocking warnings, rendered by MarkdownWarnings. */
    readonly warnings: PreviewPayload['warnings']
    /**
     * Whether the D-15 warnings block renders next to the body. The
     * editor's Preview tab (the default) shows it — the warnings are
     * the draft-authoring aid. The help window (T-214) passes false:
     * its corpus is shipped app content, where a warning would be a
     * content bug (guarded by the registry's own tests), not
     * reader-facing UI — and MarkdownWarnings' clean-text hint would
     * otherwise sit under every article (D-306 reading 4).
     */
    readonly showWarnings?: boolean
  }>(),
  { showWarnings: true },
)
</script>

<template>
  <!-- The single v-html in src/ — see the script header. -->
  <!-- eslint-disable-next-line vue/no-v-html -->
  <div class="ie-preview" v-html="html"></div>
  <MarkdownWarnings v-if="showWarnings" :warnings="warnings" />
</template>
