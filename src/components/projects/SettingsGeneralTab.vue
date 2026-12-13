<script setup lang="ts">
// The settings General panel's fields (T-160, PRJ-008/009/011): the
// mock-up's name/label grid, the LIVE-previewed label chip, the
// description with its counter, the palette fieldset and the read-only
// meta — a fragment; the dialog's .ps-panel flex column spaces the
// children exactly like the reference's direct children.
//
// The field VALUES are the dialog's draft through `defineModel` models
// (the dialog owns the draft and the save; the panel renders and
// reports — no local field state). The §6.9 verdicts arrive as props
// (the dialog's live computeds over ./settings-facts validators, the
// backend's own arms) and wire the aria-invalid/aria-describedby pair;
// the duplicate-name warning is the dialog's store-side computed — a
// WARNING (§6.9/D-201: saved, not refused), so it never sets
// aria-invalid and never blocks the save.
//
// The palette is the FIXED twelve members of src/lib/project-colors
// (the payload carries no palette — a fixed vocabulary is not
// per-opening data): each swatch is a radio button whose fill resolves
// the member's theme-aware token (`var(--proj-<member>)`, the Archived
// window's dot pattern, T-146) and whose aria-label/tooltip is the
// localized member name. DB-040: selected = ring + check mark, never
// color-only.
//
// The counter counts the §6.9 stored truth — the NUL-stripped code
// points (./settings-facts descriptionLength) — over the §6.9 bound
// ("up to 1000 characters"), rendered from ./settings-facts
// DESCRIPTION_LIMIT: the limit is the constant, not a second spelling
// (D-590; the backend's private twin is pinned equal by
// settings-facts.spec.ts). The composer's n() formats the number per
// locale. No maxlength: the §6.9 limits govern code points, while the
// HTML attribute counts UTF-16 units and would silently block legal
// astral text — the live error plus the dialog's save gate are the
// bounds.
//
// The read-only rows (PRJ-008/021: visible, not editable — the AC's
// "the path cannot be changed" is the absence of any control carrying
// it) show path, origin wording and the last-sync stamp: display facts
// of the payload, formatted at the mapping through src/date, "Never"
// before the first sync (OUT-020).
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import type { CatalogKey } from '../../i18n'
import { PROJECT_COLORS, type ProjectColor } from '../../lib/project-colors'
import { DESCRIPTION_LIMIT, descriptionLength, type ProjectSettingsFacts } from './settings-facts'

const props = defineProps<{
  /** The opening's project facts (the read-only half of the panel). */
  readonly facts: ProjectSettingsFacts
  /** The live §6.9 verdict keys from the dialog; null renders nothing. */
  readonly nameError: CatalogKey | null
  readonly labelError: CatalogKey | null
  readonly descriptionError: CatalogKey | null
  /** The duplicate-name warning's finished string; null renders nothing. */
  readonly nameWarning: string | null
}>()

const name = defineModel<string>('name', { required: true })
const label = defineModel<string>('label', { required: true })
const color = defineModel<ProjectColor>('color', { required: true })
const description = defineModel<string>('description', { required: true })

const { t, n } = useI18n()

const nameFieldId = useId()
const nameErrorId = useId()
const nameWarningId = useId()
const labelFieldId = useId()
const labelErrorId = useId()
const descriptionFieldId = useId()
const descriptionErrorId = useId()
const descriptionCountId = useId()

/** The aria-describedby list: only the rendered notes, in DOM order;
 * undefined renders no attribute at all. */
const nameDescribedBy = computed(() => {
  const ids = [
    props.nameError !== null ? nameErrorId : null,
    props.nameWarning !== null ? nameWarningId : null,
  ].filter((id) => id !== null)
  return ids.length > 0 ? ids.join(' ') : undefined
})

const labelDescribedBy = computed(() => (props.labelError !== null ? labelErrorId : undefined))

/** The description describes itself with the LIVE counter (visible
 * while typing) plus the error when one shows. */
const descriptionDescribedBy = computed(() =>
  props.descriptionError !== null
    ? `${descriptionCountId} ${descriptionErrorId}`
    : descriptionCountId,
)

/**
 * Each member's localized name (the swatch's tooltip/aria-label) — a
 * typed table so a typo or a renamed key fails vue-tsc, not a render.
 */
const COLOR_NAME_KEYS = {
  red: 'projects.settings.paletteNames.red',
  orange: 'projects.settings.paletteNames.orange',
  amber: 'projects.settings.paletteNames.amber',
  lime: 'projects.settings.paletteNames.lime',
  green: 'projects.settings.paletteNames.green',
  teal: 'projects.settings.paletteNames.teal',
  cyan: 'projects.settings.paletteNames.cyan',
  blue: 'projects.settings.paletteNames.blue',
  indigo: 'projects.settings.paletteNames.indigo',
  violet: 'projects.settings.paletteNames.violet',
  pink: 'projects.settings.paletteNames.pink',
  slate: 'projects.settings.paletteNames.slate',
} satisfies Record<ProjectColor, CatalogKey>

const colorName = (member: ProjectColor): string => t(COLOR_NAME_KEYS[member])

/** The swatch fill: the member's theme-aware palette token (T-146). */
const swatchStyle = (member: ProjectColor): Record<string, string> => ({
  '--c': `var(--proj-${member})`,
})

/** The origin wording (the demo's "Manual" / "Found by scan"). */
const originText = computed(() =>
  props.facts.origin === 'manual'
    ? t('projects.settings.originManual')
    : t('projects.settings.originScan'),
)
</script>

<template>
  <div class="ps-grid">
    <div class="ps-field">
      <label class="field-label" :for="nameFieldId">{{ t('projects.settings.nameLabel') }}</label>
      <input
        :id="nameFieldId"
        v-model="name"
        class="ps-input"
        type="text"
        autocomplete="off"
        :aria-invalid="props.nameError !== null"
        :aria-describedby="nameDescribedBy"
      />
      <p v-if="props.nameError !== null" :id="nameErrorId" class="ps-error">
        {{ t(props.nameError) }}
      </p>
      <p v-if="props.nameWarning !== null" :id="nameWarningId" class="ps-warning">
        {{ props.nameWarning }}
      </p>
    </div>

    <div class="ps-field">
      <label class="field-label" :for="labelFieldId">
        {{ t('projects.settings.labelLabel') }}
      </label>
      <div class="ps-label-row">
        <input
          :id="labelFieldId"
          v-model="label"
          class="ps-input"
          type="text"
          autocomplete="off"
          :aria-invalid="props.labelError !== null"
          :aria-describedby="labelDescribedBy"
        />
        <!-- PRJ-008/009: the label previews LIVE, as typed (uppercase
             via the CSS rule; case is kept in the stored value); the
             reference's empty fallback is the em dash (app.js's
             `p.label || '—'`). -->
        <span class="chip ps-label-chip" :title="t('projects.settings.labelPreviewTitle')">
          {{ label.trim() === '' ? t('projects.settings.labelPreviewEmpty') : label }}
        </span>
      </div>
      <p v-if="props.labelError !== null" :id="labelErrorId" class="ps-error">
        {{ t(props.labelError) }}
      </p>
    </div>
  </div>
  <p class="ps-hint">{{ t('projects.settings.nameHint') }}</p>

  <div class="ps-field">
    <label class="field-label" :for="descriptionFieldId">
      {{ t('projects.settings.descriptionLabel') }}
    </label>
    <textarea
      :id="descriptionFieldId"
      v-model="description"
      class="ps-textarea"
      rows="3"
      :placeholder="t('projects.settings.descriptionPlaceholder')"
      :aria-invalid="props.descriptionError !== null"
      :aria-describedby="descriptionDescribedBy"
    ></textarea>
    <p :id="descriptionCountId" class="ps-hint">
      {{
        t('projects.settings.descCount', {
          length: n(descriptionLength(description)),
          limit: n(DESCRIPTION_LIMIT),
        })
      }}
    </p>
    <p v-if="props.descriptionError !== null" :id="descriptionErrorId" class="ps-error">
      {{ t(props.descriptionError) }}
    </p>
  </div>

  <fieldset class="ps-field ps-palette">
    <legend class="field-label">{{ t('projects.settings.colorLabel') }}</legend>
    <div class="ps-swatches">
      <label
        v-for="member in PROJECT_COLORS"
        :key="member"
        class="ps-swatch"
        :title="colorName(member)"
      >
        <input
          v-model="color"
          type="radio"
          name="ps-color"
          :value="member"
          :aria-label="colorName(member)"
        />
        <span class="ps-swatch-fill" :style="swatchStyle(member)"></span>
      </label>
    </div>
    <p class="ps-hint">{{ t('projects.settings.paletteHint') }}</p>
  </fieldset>

  <!-- Read-only (PRJ-009/021): path, origin, last sync — no control
       carries them (the AC's "the path cannot be changed"). -->
  <div class="ps-readonly">
    <div class="ps-readonly-row">
      <span class="ps-readonly-key">{{ t('projects.settings.pathKey') }}</span>
      <code class="ps-path">{{ props.facts.path }}</code>
    </div>
    <div class="ps-readonly-row">
      <span class="ps-readonly-key">{{ t('projects.settings.addedKey') }}</span>
      <span>{{ originText }}</span>
    </div>
    <div class="ps-readonly-row">
      <span class="ps-readonly-key">{{ t('projects.settings.lastSyncKey') }}</span>
      <span>{{ props.facts.syncedAt ?? t('projects.settings.lastSyncNever') }}</span>
    </div>
  </div>
</template>
