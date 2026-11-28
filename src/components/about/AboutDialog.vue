<script setup lang="ts">
// The About window (T-367, UPD-005, REL-004): the mock-up's
// #about-dialog (docs/prototype/index.html 3844–3934) on the T-149
// dialog contract — BaseModal (size md — the reference's bare .modal
// width) driven by the owner's Dialog object (the app-level registry's
// 'help.about' kind: the settings section's link opens it). The
// product facts render as definition rows from the payload (the brand
// line with the version chip, the identifier, the author, the dual
// license with its two links, the repository, the stable-channel line
// — D-27); the dependency licenses are the collapsible <details>
// (REL-004); the update block renders its at-rest state — the "Check
// for updates" button and the initial "Last check: never" hint in the
// aria-live area (the check itself, its result states and the install
// flow are the update card's, UPD-001…003). No behavior: the links are
// real anchors (the mock-up's hrefs), the button is inert; Close is
// the form's method="dialog" return value, re-emitted as the typed
// result.
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '../ui/BaseModal.vue'
import { toResult } from '../ui/useDialog'
import type { AppDialogOf, AppDialogs } from '../ui/app-dialogs'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: AppDialogOf<'help.about'>
}>()

const { t } = useI18n()

const titleId = useId()

/** The window's payload (the dialog is mounted only while open). */
const payload = computed((): AppDialogs['help.about']['payload'] => {
  const value = props.dialog.payload
  if (value === null) throw new Error('AboutDialog mounted while not open')
  return value
})

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => props.dialog.hide(toResult<'close'>(raw))
</script>

<template>
  <BaseModal :open="props.dialog.open" size="md" :labelled-by="titleId" @close="onClose">
    <form method="dialog">
      <h2 :id="titleId">{{ t('about.title') }}</h2>

      <div class="about-brand">
        <span class="brand-mark about-brand-mark" aria-hidden="true"></span>
        <span>{{ payload.productName }}</span>
        <span class="chip">{{ payload.version }}</span>
      </div>

      <dl class="about-info">
        <div class="about-row">
          <dt>{{ t('about.versionKey') }}</dt>
          <dd>{{ payload.version }}</dd>
        </div>
        <div class="about-row">
          <dt>{{ t('about.identifierKey') }}</dt>
          <dd>
            <code>{{ payload.identifier }}</code>
          </dd>
        </div>
        <div class="about-row">
          <dt>{{ t('about.authorKey') }}</dt>
          <dd>{{ payload.author }}</dd>
        </div>
        <div class="about-row">
          <dt>{{ t('about.licenseKey') }}</dt>
          <dd>
            <i18n-t keypath="about.licenseValue" tag="span" scope="global">
              <template #mit>
                <a
                  href="https://opensource.org/license/mit"
                  target="_blank"
                  rel="noopener noreferrer"
                  :title="t('about.licenseMitTitle')"
                >
                  {{ t('about.licenseMit') }}
                </a>
              </template>
              <template #apache>
                <a
                  href="https://www.apache.org/licenses/LICENSE-2.0"
                  target="_blank"
                  rel="noopener noreferrer"
                  :title="t('about.licenseApacheTitle')"
                >
                  {{ t('about.licenseApache') }}
                </a>
              </template>
            </i18n-t>
          </dd>
        </div>
        <div class="about-row">
          <dt>{{ t('about.repositoryKey') }}</dt>
          <dd>
            <a
              :href="payload.repositoryUrl"
              target="_blank"
              rel="noopener noreferrer"
              :title="t('about.repositoryTitle')"
            >
              {{ payload.repositoryLabel }}
            </a>
          </dd>
        </div>
        <div class="about-row">
          <dt>{{ t('about.channelKey') }}</dt>
          <dd>{{ t('about.channelValue') }}</dd>
        </div>
      </dl>

      <details class="about-licenses">
        <summary>{{ t('about.licensesSummary') }}</summary>
        <ul class="about-license-list">
          <li v-for="license in payload.licenses" :key="license">{{ license }}</li>
        </ul>
        <p class="ps-hint">{{ t('about.licensesHint') }}</p>
      </details>

      <div class="about-update">
        <button type="button" class="btn btn-primary">{{ t('about.checkUpdates') }}</button>
        <!-- The update check's aria-live area at rest (UPD-001…003's
             other states are the update card's). -->
        <div class="about-check-result" aria-live="polite">
          <p class="ps-hint">{{ t('about.checkNever') }}</p>
        </div>
      </div>

      <div class="modal-actions">
        <button value="close" class="btn btn-ghost">{{ t('about.close') }}</button>
      </div>
    </form>
  </BaseModal>
</template>
