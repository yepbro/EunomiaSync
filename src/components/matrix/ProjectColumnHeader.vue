<script setup lang="ts">
// One project column header (T-364, MAIN-028, MAIN-033, UI-023): the
// internals of the mock-up's `th.c-proj` (docs/prototype/index.html
// 199–363) as a component — the color chip, the short label, the full
// name in the tooltip and an sr-only span, the per-status sub-line
// (icon + short text, or the short last-sync time on a clean column),
// and the header icon cluster app.js injects (edit, file preview, the
// "⋮" column menu — app.js 5079–5121; glyphs inlined as the ICONS
// markup facts). The "⋮" opens the column menu through the matrix's
// ONE floating-layer owner (T-368, useFloatingLayer via
// provide/inject): the header holds NO layer state — the
// aria-expanded fact derives from the owner state's trigger.
// BARE-MOUNT FALLBACK (D-294 reading 3): without a provider this
// header falls back to the same module singleton and renders its own
// MatrixFloatingLayer instance (the DEV showcases and the component
// specs mount headers bare); under the frame's provider the fallback
// stays dormant and the frame's single host renders the layer. The
// menu's select actions are the bulk-operations card's (§7.4, T-184 —
// through the payload's onSelect seam); the skeleton writes nothing.
// CONTAINER-AGNOSTIC: props in, one header cell out — no DOM-order
// traversal. SINCE T-169 the header renders the grid's header cell —
// a `div[role="columnheader"]`, the ARIA-grid twin of the old `<th>`
// (MAIN-010/NFR-022) — and takes the OPTIONAL `gridColumn` fact from
// the grid (the column index for aria-colindex, the flex margin for
// the row's flow placement); without it (the bare-mounted showcases
// and specs) it renders the pre-T-169 static markup.
import { computed, inject, useTemplateRef, type CSSProperties } from 'vue'
import { useI18n } from 'vue-i18n'
import MatrixFloatingLayer from './MatrixFloatingLayer.vue'
import { FloatingLayerKey, useFloatingLayer } from './floating'
import type { Project, ProjectStatus } from '../../stores/projects/types'

const props = defineProps<{
  /** The column's project (the header shows its label, color, status). */
  readonly project: Project
  /**
   * The column's grid fact (T-169): the column's index in the VISIBLE
   * list — absolute (over the whole served set) only while no project
   * is filtered away, which is the resting world (since T-180/D-316
   * the filter shortens the list; the ARIA numbering stays truthful:
   * aria-colindex is the visible-list position and aria-colcount the
   * visible count). 0-based, the grid adds the two pinned columns.
   * `inset` — the cell's flex margin-inline-start, non-zero for the
   * window's first column only (the corner pair consumes the pinned
   * strip, so the first header pushes itself to its column's content
   * x; the following headers sit adjacent in flow). The headers are
   * FLOW items, not absolute cells: the row's height must come from
   * their two-line content (the reference's `th` sized the row;
   * absolute cells contribute no height — the round-1 review's P2-3).
   * Absent on bare mounts — the header then renders unpositioned,
   * exactly the pre-T-169 markup.
   */
  readonly gridColumn?: { readonly index: number; readonly inset: number }
}>()

const { t } = useI18n()

/**
 * The short last-sync stamp of a clean column (MAIN-028: "19 Nov,
 * 09:14") derived from the seed's long display stamp ("19 Nov 2026,
 * 09:14 (UTC+3)") — the demo's format fact; the real-data card
 * (T-169's family) formats with Intl per UI-020 and replaces this.
 */
const shortSyncStamp = computed(() => {
  const match = /^(\d{1,2} [A-Za-z]{3}) \d{4}, (\d{2}:\d{2})/.exec(props.project.syncedAt)
  return match === null ? props.project.syncedAt : `${match[1]}, ${match[2]}`
})

/** The header tooltip: the full name, the status sentence, the stamp. */
const headerTitle = computed(() => {
  const name = props.project.name
  const stamp = props.project.syncedAt
  switch (props.project.status) {
    case 'ok':
    case 'dirty':
      return t('matrix.header.titleOk', { project: name, stamp })
    case 'external':
      return t('matrix.header.titleExternal', { project: name, stamp })
    case 'unavailable':
      return t('matrix.header.titleUnavailable', { project: name, stamp })
    case 'deleted':
      return t('matrix.header.titleDeleted', {
        project: name,
        file: props.project.baseFile,
        stamp,
      })
    default: {
      const exhaustive: never = props.project.status
      throw new Error(`unknown project status: ${String(exhaustive)}`)
    }
  }
})

/** The sub-line: a clean column shows the short last-sync stamp. */
const isOk = computed(() => props.project.status === 'ok')

/** The sub-line text per status (MAIN-028: icon + visible short text). */
const statusText = computed(() => {
  switch (props.project.status) {
    case 'dirty':
      return t('matrix.header.subDirty')
    case 'external':
      return t('matrix.header.subExternal')
    case 'unavailable':
      return t('matrix.header.subUnavailable')
    case 'deleted':
      return t('matrix.header.subDeleted')
    case 'ok':
      return shortSyncStamp.value
    default: {
      const exhaustive: never = props.project.status
      throw new Error(`unknown project status: ${String(exhaustive)}`)
    }
  }
})

// --- The menu rides the ONE floating-layer owner (T-368): the
// --- header holds no layer state — the "⋮" toggles through the owner.
// Bare mounts (no provider — the showcases, the specs) fall back to
// the same module singleton and render their own host instance;
// provided headers render nothing here (the frame's host does).
const provided = inject(FloatingLayerKey)
const layer = provided ?? useFloatingLayer()
const bareHost = provided === undefined

/** The "⋮" element — the trigger the owner's state names when open. */
const menuBtn = useTemplateRef<Element>('menuBtn')

/** True while THIS header's "⋮" is the open layer's trigger. */
const menuOpen = computed(
  () =>
    layer.state.value !== null &&
    layer.state.value.kind === 'menu' &&
    layer.state.value.trigger === menuBtn.value,
)

const toggleMenu = (): void => {
  if (menuOpen.value) {
    layer.close()
    return
  }
  if (menuBtn.value === null) return
  // No onSelect yet: the menu items are the bulk-operations card's
  // behavior (§7.4, T-184) — the skeleton's owner closes on select
  // and writes nothing.
  layer.open({ kind: 'menu' }, menuBtn.value)
}

// The status type guard for the template's icon branches (a ProjectStatus
// narrow, since only two statuses draw an icon).
const hasWarningIcon = (status: ProjectStatus): boolean =>
  status === 'external' || status === 'deleted'

/**
 * The header cell's grid placement (T-169): a flow item in the header
 * row's flex line, pushed to its column's content x by the flex
 * margin (the window's first column carries the whole pinned-strip
 * offset; the rest sit adjacent at one column width apart). Flow, not
 * absolute — the row's height must come from this cell's two-line
 * content. Undefined on bare mounts (no grid fact): the header keeps
 * the pre-T-169 static flow.
 */
const gridStyle = computed<CSSProperties | undefined>(() => {
  const col = props.gridColumn
  if (col === undefined) return undefined
  return { marginInlineStart: `${col.inset}px` }
})
</script>

<template>
  <!-- The grid's header cell (T-169): the ARIA-grid twin of the old
       <th> — role=columnheader, aria-colindex only under the grid,
       margin-placed in the header row's flex line by the inline
       style there. -->
  <div
    role="columnheader"
    class="c-proj"
    :aria-colindex="gridColumn === undefined ? undefined : gridColumn.index + 3"
    :style="gridStyle"
    :title="headerTitle"
  >
    <span class="proj-line">
      <span class="proj-color" :style="{ '--c': project.color }" aria-hidden="true"></span>
      <span class="proj-label">{{ project.label }}</span>
      <span class="proj-name visually-hidden">{{ project.name }}</span>
      <!-- Edit project (PRJ-008) — the settings-modal card's behavior. -->
      <button
        type="button"
        class="cell-icon cell-icon--edit proj-edit"
        :title="t('matrix.header.editProject', { project: project.name })"
        :aria-label="t('matrix.header.editProject', { project: project.name })"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.03a.996.996 0 0 0 0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"
          />
        </svg>
      </button>
      <!-- File preview (MAIN-033) — the preview card's behavior. -->
      <button
        type="button"
        class="cell-icon proj-preview"
        :title="t('matrix.header.previewFile', { project: project.name })"
        :aria-label="t('matrix.header.previewFile', { project: project.name })"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M14 2H6c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z"
          />
        </svg>
      </button>
      <!-- Column actions menu, at the cell's right edge (UI-023). -->
      <button
        ref="menuBtn"
        type="button"
        class="cell-icon col-menu-btn"
        :aria-haspopup="true"
        :aria-expanded="menuOpen"
        :title="t('matrix.header.columnActions', { project: project.name })"
        :aria-label="t('matrix.header.columnActions', { project: project.name })"
        @click="toggleMenu()"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"
          />
        </svg>
      </button>
    </span>
    <span v-if="isOk" class="proj-sub">{{ statusText }}</span>
    <!-- Dirty: the dot, then the text (the mock-up's st-dirty line). -->
    <span v-else-if="project.status === 'dirty'" class="proj-sub st-dirty">
      <span class="dot" aria-hidden="true"></span>
      {{ statusText }}
    </span>
    <!-- External / deleted: the warning triangle (the mock-up's
         st-warn line). -->
    <span v-else-if="hasWarningIcon(project.status)" class="proj-sub st-warn">
      <svg class="ic" viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="M8 2.6 14.4 13.4H1.6Z"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linejoin="round"
        />
        <path d="M8 6.8v3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
        <circle cx="8" cy="11.6" r=".9" fill="currentColor" />
      </svg>
      {{ statusText }}
    </span>
    <!-- Unavailable: the circle-slash (the mock-up's st-off line). -->
    <span v-else class="proj-sub st-off">
      <svg class="ic" viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="5.4" fill="none" stroke="currentColor" stroke-width="1.5" />
        <path
          d="M4.6 11.4l6.8-6.8"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
        />
      </svg>
      {{ statusText }}
    </span>
    <!-- Bare-mount fallback (D-294 reading 3, the script comment): a
         provided header renders nothing here — the grid's host does. -->
    <MatrixFloatingLayer v-if="bareHost && menuOpen" />
  </div>
</template>
