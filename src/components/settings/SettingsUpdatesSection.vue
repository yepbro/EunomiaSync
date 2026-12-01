<script setup lang="ts">
// The Settings window's "Updates and About" section (T-367 skeleton,
// live since T-209; DEF-001…004, UPD-001…005, D-10): the mock-up's
// fifth set-body section (docs/prototype/index.html 3569–3601) — the
// check-at-startup checkbox with its UPD-002 hint and the four link
// buttons.
//
// THE FLAG IS LIVE (UPD-001's "if turned on in settings"): the
// checkbox edits the §6.5 `update.check_on_start` — the section
// renders the window's update draft and emits `commit` on change; the
// window folds it into the ONE serialized ask (the apply-on-change
// posture; no state here — the draft is the window's).
//
// THE OPENINGS ARE THE WINDOW'S (the skeleton's recorded posture —
// the section only emits): "Check for updates" opens the About window
// AND starts the check (UPD-001's sentence; the payload's `startCheck`
// seam — the T-211 follow-up this card absorbs), "About…" opens it
// bare (UPD-005's entry — the registry's recorded owner; without the
// wiring the window has no production opener), "Excluded paths…"
// opens the D-10 exclusions window (D-310's recorded deferral: the
// window is self-contained since T-167), and "Archived projects…"
// opens the D-10 archived window — LIVE since T-439 (D-396 reading 6:
// the window reads the projects store's include_archived list, so the
// opening carries no data; D-331's recorded-inert reading retired —
// the seed stand-in it rested on is gone).
import { useId } from 'vue'
import { useI18n } from 'vue-i18n'

defineProps<{
  /** The drafted check-at-startup flag (the window's update draft). */
  readonly checkOnStart: boolean
}>()

const emit = defineEmits<{
  /** Folds the toggled flag into the window's update draft (the ask). */
  commit: [checkOnStart: boolean]
  /** Opens the About window bare (UPD-005). */
  'open-about': []
  /** Opens the About window and starts the check (UPD-001). */
  'open-about-check': []
  /** Opens the Excluded paths window (D-10, §6.2). */
  'open-excluded': []
  /** Opens the Archived projects window (D-10, PRJ-013…018). */
  'open-archived': []
}>()

const { t } = useI18n()

const titleId = useId()
</script>

<template>
  <section class="ps-section" :aria-labelledby="titleId">
    <h3 :id="titleId" class="ps-section-title">{{ t('settings.updatesTitle') }}</h3>

    <div class="ps-field">
      <label class="ps-check-row">
        <input
          type="checkbox"
          :checked="checkOnStart"
          @change="emit('commit', ($event.target as HTMLInputElement).checked)"
        />
        {{ t('settings.checkOnStart') }}
      </label>
      <p class="ps-hint">{{ t('settings.updatesHint') }}</p>
      <div class="set-buttons">
        <button type="button" class="btn btn-ghost" @click="emit('open-archived')">
          {{ t('settings.openArchived') }}
        </button>
        <button type="button" class="btn btn-ghost" @click="emit('open-excluded')">
          {{ t('settings.openExclusions') }}
        </button>
        <button type="button" class="btn btn-ghost" @click="emit('open-about')">
          {{ t('settings.openAbout') }}
        </button>
        <button type="button" class="btn btn-ghost" @click="emit('open-about-check')">
          {{ t('settings.checkUpdates') }}
        </button>
      </div>
    </div>
  </section>
</template>
