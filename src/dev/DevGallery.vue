<script setup lang="ts">
// The DEV-only screen gallery (T-363): a small launcher that lists the
// ported screens (src/dev/screens.ts) and opens one through the
// `#screen=<id>` hash — read on mount and on every `hashchange`. The
// whole component exists only in DEV builds: App.vue mounts it through
// a DEV-guarded defineAsyncComponent, so the production bundle
// excludes it (and, with it, the only static path to src/dev/** — the
// build's dist/ grep is the standing proof). Its styles are a scoped
// block on purpose: Tailwind's source detection would otherwise emit
// this launcher's utility classes into the production CSS even with
// the component's JS excluded, and component styles ride the same
// dead import branch, so they stay out too.
//
// The shell entry's component is `null` (it is the running app):
// selecting it clears the hash. A screen WITH a component is mounted
// below the launcher. Dialog screens take the gallery's Dialog object
// (the gallery is their owner — the owner rule of T-149); showcase
// screens own their own dialogs internally and ignore the binding.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useDialog } from '../components/ui/useDialog'
import { screens } from './screens'

const { t } = useI18n()

/** The launcher's own panel visibility. */
const panelOpen = ref(false)

/** The id from `#screen=<id>`, or null when the hash names no screen. */
const activeId = ref<string | null>(null)

const readHash = (): void => {
  const match = /^#screen=(.+)$/.exec(window.location.hash)
  activeId.value = match?.[1] ?? null
}

/** True while the hash names a screen this registry knows. */
const activeScreen = computed(() => screens.find((screen) => screen.id === activeId.value) ?? null)

/**
 * The gallery's dialog state for the directly-registered dialog
 * screens (payload-less ones — the data windows ride showcases that
 * own their controllers). Opened on every screen selection; a close
 * from inside the dialog returns to the shell.
 */
const galleryDialog = useDialog<void, unknown>()

watch(activeId, (id) => {
  if (id !== null) galleryDialog.show()
})

// Closing the mounted dialog screen from inside (its hide through the
// gallery's controller) returns to the shell: the hash clears, the
// component unmounts. Showcase screens never hide this controller, so
// this only fires for the direct registrations — the same behavior as
// the pre-T-149 screenOpen binding.
watch(
  () => galleryDialog.open,
  (isOpen) => {
    if (!isOpen && activeScreen.value !== null) window.location.hash = ''
  },
)

// The shell entry IS the running app: selecting it clears the hash
// (unmounting any open screen) instead of writing its own.
const openScreen = (screen: (typeof screens)[number]): void => {
  if (screen.component === null) {
    window.location.hash = ''
    return
  }
  window.location.hash = `#screen=${screen.id}`
}

onMounted(() => {
  readHash()
  window.addEventListener('hashchange', readHash)
})

onBeforeUnmount(() => {
  window.removeEventListener('hashchange', readHash)
})
</script>

<template>
  <div class="dev-gallery">
    <button
      type="button"
      class="btn btn-ghost"
      :aria-label="t('dev.gallery.launcherLabel')"
      @click="panelOpen = !panelOpen"
    >
      {{ t('dev.gallery.launcherLabel') }}
    </button>

    <div v-if="panelOpen" class="dev-gallery-panel">
      <p class="dev-gallery-title">{{ t('dev.gallery.panelTitle') }}</p>
      <button
        v-for="screen in screens"
        :key="screen.id"
        type="button"
        class="btn btn-ghost dev-gallery-entry"
        :aria-pressed="screen.id === activeId"
        :aria-label="t('dev.gallery.openScreen', { title: screen.title })"
        @click="openScreen(screen)"
      >
        {{ screen.title }}
        <span v-if="screen.id === activeId" aria-hidden="true">•</span>
      </button>
      <p class="dev-gallery-hint">{{ t('dev.gallery.hint') }}</p>
    </div>

    <!-- A registered screen with a component: mounted open. Dialog
         screens consume the gallery's controller; showcases ignore it
         (the shell entry, component null, never lands here). -->
    <component
      :is="activeScreen.component"
      v-if="activeScreen !== null && activeScreen.component !== null"
      :dialog="galleryDialog"
    />
  </div>
</template>

<style scoped>
/* Dev-only styling for the launcher (kept off Tailwind utilities —
   see the script header); tokens come from theme.css / base.css. */
.dev-gallery {
  position: fixed;
  /* Cleared above the syncbar (the owner's live report, 2026-12-05): at
     bottom: 12px the launcher sat ON the Run sync button — both occupy
     the viewport's bottom-left corner. The syncbar is one fixed row of
     ~51px (2×10px padding + a ~31px control + 1px border), so 64px =
     that row plus a 13px gap. The open screen panel keeps growing
     upward from here over the scroll area — the overlay posture is the
     gallery's own; the transient error strip above the footer can sit
     under the launcher (dev-only tooling, accepted). */
  bottom: 64px;
  left: 12px;
  z-index: 50;
  font-size: 13px;
}

.dev-gallery-panel {
  margin-block-start: 8px;
  display: flex;
  width: 288px;
  flex-direction: column;
  align-items: stretch;
  gap: 4px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface);
  padding: 12px;
}

.dev-gallery-title {
  margin: 0;
  font-weight: 600;
}

.dev-gallery-entry {
  justify-content: flex-start;
}

.dev-gallery-hint {
  margin: 0;
  font-size: 11px;
  color: var(--ink-muted);
}
</style>
