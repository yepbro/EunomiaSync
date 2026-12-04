<script setup lang="ts">
// The About window (T-212, UPD-005, REL-004): the mock-up's
// #about-dialog (docs/prototype/index.html 3844–3934) on the T-149
// dialog contract — BaseModal (size md — the reference's bare .modal
// width) driven by the owner's Dialog object (the app-level registry's
// 'help.about' kind: the settings section's link opens it). The window
// is self-contained (D-326 reading 1, the ExcludedPathsDialog/Activity
// void-payload posture): it reads its OWN `app_info` on mount and
// holds the answer as ONE wire object (the architecture review's M6
// ruling — the fact block renders only after the wire spoke, claiming
// nothing in flight or over a failed read). The wire-served facts
// render verbatim (version, identifier, author, repository — the
// label derived from the URL's scheme-stripped form, one source); the
// static facts the wire does not serve live in about-facts (the brand
// line's product name, the dependency licenses — T-235's generated
// resource, D-326 reading 3 / D-481); the dual-license display and the stable-channel line
// (D-27) are catalog text. The update block is the update card's
// (T-211, AboutUpdateCard — UPD-001…003's check, result states and
// install flow); its §7.10 envelopes AND the read's own failure land
// in BaseModal's error region (UI-011/D-260 — the one region the
// window's flows share, latest envelope wins, D-326 reading 4). The
// links are real anchors (the mock-up's hrefs); Close is the form's
// method="dialog" return value, re-emitted as the typed result.
import { computed, onMounted, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { asAppErrorWire, ipc, type AppErrorWire } from '../../ipc'
import type { AppInfo } from '../../ipc/contract'
import BaseModal from '../ui/BaseModal.vue'
import { toResult } from '../ui/useDialog'
import AboutUpdateCard from './AboutUpdateCard.vue'
import { DEPENDENCY_LICENSES, PRODUCT_NAME } from './about-facts'
import type { AppDialogOf } from '../ui/app-dialogs'
import { fireAndForget } from '../../lib/fire-and-forget'

const props = defineProps<{
  /** The owner's dialog state (T-149): open flag, payload, hide(). */
  readonly dialog: AppDialogOf<'help.about'>
}>()

const { t } = useI18n()

const titleId = useId()

/**
 * The window's fact sheet (D-326 reading 1): the ONE wire object from
 * `app_info`, held whole (M6) — null until the mount read settles, so
 * the fact block claims nothing before (or over a failed) read.
 */
const info = ref<AppInfo | null>(null)

/**
 * The window's one error region (D-326 reading 4): the read's
 * envelope AND the update card's flow envelopes land here (the card's
 * typed `error` emit; latest wins). A rejection that is not an
 * envelope marks nothing (the facade guard's quiet posture).
 */
const error = ref<AppErrorWire | null>(null)

onMounted(() => {
  fireAndForget(readFacts())
})

/** The mount read: the fact sheet in, the §7.10 envelope into the
 * region. The command is non-database (bindings.ts:29–44) — no
 * loading state, no retry surface; a re-open re-reads (BaseModal's
 * mount-on-demand). A rejection that is not an envelope marks NOTHING
 * and keeps the previous state (the facade guard's contract — the
 * card's `surface()` posture): the shared region must not lose an
 * envelope the card already lifted (review round 1 P2-1). */
async function readFacts(): Promise<void> {
  try {
    info.value = await ipc.commands.appInfo()
  } catch (caught: unknown) {
    const wire = asAppErrorWire(caught)
    if (wire !== null) error.value = wire
  }
}

/**
 * The fact block's view facts (D-326 reading 5): the wire values plus
 * the repository label derived from the URL (the scheme-stripped form
 * — the prototype's label rendering, one source). Null while the wire
 * has not spoken (the v-if gate).
 */
const facts = computed(() => {
  const value = info.value
  if (value === null) return null
  return {
    version: value.version,
    identifier: value.identifier,
    author: value.author,
    repositoryUrl: value.repository,
    repositoryLabel: value.repository.replace(/^https?:\/\//, ''),
  }
})

/** The close event's raw result mapped onto the typed union. */
const onClose = (raw: string): void => props.dialog.hide(toResult<'close'>(raw))
</script>

<template>
  <BaseModal
    :open="props.dialog.open"
    size="md"
    :labelled-by="titleId"
    :error="error"
    @close="onClose"
  >
    <form method="dialog">
      <h2 :id="titleId">{{ t('about.title') }}</h2>

      <template v-if="facts !== null">
        <div class="about-brand">
          <span class="brand-mark about-brand-mark" aria-hidden="true"></span>
          <span>{{ PRODUCT_NAME }}</span>
          <span class="chip">{{ facts.version }}</span>
        </div>

        <dl class="about-info">
          <div class="about-row">
            <dt>{{ t('about.versionKey') }}</dt>
            <dd>{{ facts.version }}</dd>
          </div>
          <div class="about-row">
            <dt>{{ t('about.identifierKey') }}</dt>
            <dd>
              <code>{{ facts.identifier }}</code>
            </dd>
          </div>
          <div class="about-row">
            <dt>{{ t('about.authorKey') }}</dt>
            <dd>{{ facts.author }}</dd>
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
                :href="facts.repositoryUrl"
                target="_blank"
                rel="noopener noreferrer"
                :title="t('about.repositoryTitle')"
              >
                {{ facts.repositoryLabel }}
              </a>
            </dd>
          </div>
          <div class="about-row">
            <dt>{{ t('about.channelKey') }}</dt>
            <dd>{{ t('about.channelValue') }}</dd>
          </div>
        </dl>
      </template>

      <details class="about-licenses">
        <summary>{{ t('about.licensesSummary') }}</summary>
        <!-- The list is a KEYBOARD-REACHABLE scroll region (T-405's
             pattern, D-356): tabindex="0" — the axe
             scrollable-region-focusable fix (WCAG 2.1.1) — so the
             arrow keys scroll the generated rows once the list is
             focused; the ring is the global UI-021 one with the
             about.css inset offset. -->
        <ul class="about-license-list" tabindex="0">
          <li v-for="license in DEPENDENCY_LICENSES" :key="license">{{ license }}</li>
        </ul>
        <p class="ps-hint">{{ t('about.licensesHint') }}</p>
      </details>

      <!-- The update card (T-211, UPD-001…003): the check button, the
           startup-verdict at-rest state, the result card and the
           confirm-gated install; its flow envelopes lift into this
           window's BaseModal error region. The T-209 opening intent
           rides the payload (`startCheck`): the window forwards it as
           the card's scripted immediate click — UPD-001's "the
           same-named button in Settings opens About and starts the
           check"; the bare opening stays at rest. -->
      <AboutUpdateCard
        :auto-check="props.dialog.payload?.startCheck === true"
        @error="error = $event"
      />

      <div class="modal-actions">
        <button value="close" class="btn btn-ghost">{{ t('about.close') }}</button>
      </div>
    </form>
  </BaseModal>
</template>
