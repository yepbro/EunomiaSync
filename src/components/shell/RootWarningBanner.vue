<script setup lang="ts">
// The NFR-023 root-warning banner (T-168): the standing strip a root
// launch on Linux shows — the files the app creates will be owned by
// root.
//
// The platform gate is the backend's (D-266 reading 1): the wire flag
// `app_info.running_as_root` is already the Linux-only fact — false on
// every other platform (the cfg twin in src-tauri/src/commands.rs) —
// so the component carries no platform condition of its own and
// renders iff the prop is true. No IPC here: the shell (App.vue)
// consumes app_info once on mount and feeds the fact down, the
// AppErrorAlert shape (pure presentational, wiring stays with the
// owner).
//
// Accessibility (D-266 reading 4): the banner mounts once, after the
// app-info fact resolves. The insertion is the announcement's
// best-effort half — role="alert" per the AppErrorAlert precedent
// ("mounting the alert announces the error"), though an insertion
// landing in the app's first paint may be treated by some assistive
// technology as initial content; what holds unconditionally is the
// other half: the standing region in the accessibility tree and in
// reading order for as long as the launch runs as root. The region is
// the visible message itself; the fact cannot flip mid-launch (the
// uid is fixed), so there is no re-announcement and no need for the
// T-152 persistent-live-region split (that pattern serves
// rapidly-changing state text). The real-root announcement half is a
// manual hand check (D-266's follow-up).
//
// Styling: root-warning-banner.css, imported by src/assets/main.css
// — theme tokens only, so the theme.spec.ts contrast pins cover the
// banner in both themes. No authored motion (D-257's stylesheet gate
// is the single motion switch).
import { useI18n } from 'vue-i18n'

defineProps<{
  /**
   * The launch fact from `app_info` (NFR-023): true only when this
   * launch runs with root privileges on Linux — the backend encodes
   * the platform gate, so true alone is render-worthy.
   */
  readonly runningAsRoot: boolean
}>()

const { t } = useI18n()
</script>

<template>
  <div v-if="runningAsRoot" role="alert" class="root-warning">
    <p class="root-warning-text">
      <span class="root-warning-icon" aria-hidden="true">⚠</span>
      {{ t('shell.rootWarning.message') }}
    </p>
  </div>
</template>
