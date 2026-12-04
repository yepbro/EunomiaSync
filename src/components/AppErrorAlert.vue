<script setup lang="ts">
// The reusable AppError alert (T-143, spec UI-011/NFR-018, §7.10): a
// pure presentational component that renders one wire `AppError` and
// answers UI-011's four questions —
//
//   - **What happened** — the localized `message_key` text, with the
//     error's `params` interpolated by vue-i18n (UI-020/NFR-006: the
//     backend never composes prose).
//   - **Where** — the `path`/`project` params on a labeled row (the
//     "where" facts §10 names). Param shapes beyond path/project are
//     not yet stable across producers, so the MVP catalog messages are
//     placeholder-free and the row is the one surface for them; every
//     param is always in the copyable envelope below.
//   - **Why** — the §10 code plus the OS facts (BKP-005: "OS code or
//     error type" stays visible, per D-034): `details.os_code` and
//     `details.os_kind` join the visible row when present;
//     `details.os_message` is raw diagnostic material and stays inside
//     the collapsed envelope (the bindings' documented contract).
//     THE ONE SANCTIONED EXCEPTION (T-204/D-363): an
//     `E_BACKUP_FAILED` envelope's `os_message` is not raw OS text but
//     the backend's own composed BKP-005 message (name, source path,
//     backups folder path, cause, recommendation — one line the
//     producer docs call the field-list carrier), and BKP-005 demands
//     the folder path and the cause IN the message — so for that one
//     code the line renders as the visible "Cause" row (verbatim, not
//     interpolated into localized copy; every other code keeps the
//     envelope-only rule).
//   - **What to do** — the §10 user action for the code, grouped in
//     `./app-error-actions.ts` (keyed by the closed ErrorCode union;
//     message-family keys ride their code's group, with the sanctioned
//     family-key override — UPD-004's rolled-back migration — and, on
//     a recovery surface (`recoveryMode`, set only by RecoveryScreen,
//     T-438/D-395), the recovery-surface override: codes whose §10
//     action presumes the main window's context — today E_VALIDATION's
//     "fix the field" — answer the §10 recovery remedy instead). The
//     action message may interpolate `params` (the UPD-004 override
//     does — the pre-migration backup path).
//   - **The no-write reassurance** (T-204, BKP-005/S10, D-363) — for a
//     code whose failure contractually guarantees no project file was
//     changed (`errorNoChangesKey`), a calm line inside the alert
//     states it explicitly; today exactly `E_BACKUP_FAILED`.
//
// Fallback policy for an unknown `message_key` (a family key the catalog
// does not carry yet, or a producer/registry drift): the title falls
// back to `errors.fallbackTitle` ("Something went wrong") — checked
// with `te()`, so the raw key string never leaks into the UI (vue-i18n
// would otherwise render it). The code, action, where row and envelope
// do not depend on the key and keep rendering.
//
// Technical details: the full §7.10 envelope (code, message_key,
// params, details) sits in a native `<details>` disclosure — collapsed
// by default, keyboard-operable for free — with a Copy button that
// puts the envelope JSON on the clipboard. The copy machinery (the
// clipboard-API-plus-fallback `copyText`, the feedback state and its
// revert timer) is the shared ./ui/useCopy extraction (T-160, M5);
// this component is its first consumer and reverts after 2.5 s — its
// own UI-011 number, passed explicitly (the settings window's copy
// buttons run PRJ-008's 1.5 s over the same helper).
//
// Accessibility: the message cluster (context, title, where/why/action
// rows) sits in a `role="alert"` assertive live region — mounting the
// alert announces the error — while the collapsed disclosure and the
// copy feedback live outside it (a live region nested in another
// re-announces unpredictably). The copy outcome is announced by a
// visually hidden `role="status"` region and is never color-only: the
// button label flips to "Copied" or "Copy failed", reverting after
// 2.5 s.
//
// The component is pure: `error` (+ the optional `contextKey` /
// `recoveryMode`) in, no IPC, no store. Callers catch the rejected
// `ipc.commands.*` promise and pass the wire payload; wiring it into
// screens is the screens' tasks (the same tested-today/consumed-later
// shape as the T-013 registry itself).
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { AppErrorWire } from '../ipc'
import { errorActionKey, errorNoChangesKey } from './app-error-actions'
import { useCopyFeedback } from './ui/useCopy'

/**
 * The operation the caller was performing, as a catalog key (e.g.
 * `'project.add.title'`) — rendered as a muted lead-in line above the
 * title when the key exists in the catalog; unknown keys render
 * nothing (same discipline as the title fallback: no raw key strings
 * in the UI).
 */
const props = defineProps<{
  /** The §7.10 wire error to render. */
  error: AppErrorWire
  /** Optional i18n key naming the operation that failed. */
  contextKey?: string
  /**
   * The caller renders on the recovery screen (the E_DB_CORRUPT mode
   * screen, D-330): codes whose §10 user action presumes the main
   * window's context (today E_VALIDATION's "fix the field" — the
   * screen has no fields) answer §10's own recovery remedy instead
   * (T-438/D-395, the catalog's ERROR_RECOVERY_ACTION_OVERRIDES).
   * RecoveryScreen is the sole caller that sets this — the context
   * fact lives with the screen, the §10 mapping with the catalog.
   */
  recoveryMode?: boolean
}>()

const { t, te } = useI18n()

/** "What happened": the message_key text (params interpolated) or the honest fallback. */
const title = computed(() =>
  te(props.error.message_key)
    ? t(props.error.message_key, props.error.params)
    : t('errors.fallbackTitle'),
)

/** The caller's operation line, when a resolvable context key was given. */
const context = computed(() =>
  props.contextKey !== undefined && te(props.contextKey) ? t(props.contextKey) : null,
)

/** "Where": the path/project params, composed per what is present. */
const whereText = computed(() => {
  const { path, project } = props.error.params
  if (path !== undefined && project !== undefined)
    return t('errors.where.projectPath', { path, project })
  if (path !== undefined) return t('errors.where.path', { path })
  if (project !== undefined) return t('errors.where.project', { project })
  return null
})

/** "Why": the code plus the visible OS facts (os_code/os_kind, BKP-005). */
const whyText = computed(() => {
  const { code } = props.error
  const details = props.error.details
  const osCode = details?.os_code ?? null
  const osKind = details?.os_kind ?? null
  if (osCode !== null && osKind !== null)
    return t('errors.why.osCodeKind', { code, osCode: String(osCode), osKind })
  if (osCode !== null) return t('errors.why.osCode', { code, osCode: String(osCode) })
  if (osKind !== null) return t('errors.why.kind', { code, osKind })
  return t('errors.why.code', { code })
})

/**
 * "Cause" (T-204/D-363): the producer-composed BKP-005 line of an
 * `E_BACKUP_FAILED` envelope — the backups folder path and the cause
 * explanation BKP-005 demands in the message — rendered verbatim as
 * its own row. Every other code keeps `os_message` envelope-only
 * (the bindings' raw-material rule); a missing line renders no row.
 */
const causeText = computed(() => {
  if (props.error.code !== 'E_BACKUP_FAILED') return null
  return props.error.details?.os_message ?? null
})

/** The no-write reassurance's key, when the code guarantees it (D-363). */
const noChangesKey = computed(() => errorNoChangesKey(props.error.code))

/** "What to do": the §10 user action group (or an override — the
 * family-key one, or the recovery-surface one when the caller declared
 * the recovery screen, T-438/D-395). */
const actionText = computed(() =>
  t(
    errorActionKey(props.error.code, props.error.message_key, {
      recoverySurface: props.recoveryMode ?? false,
    }),
    props.error.params,
  ),
)

/** The copyable §7.10 envelope, stable field order, 2-space JSON. */
const envelope = computed(() =>
  JSON.stringify(
    {
      code: props.error.code,
      message_key: props.error.message_key,
      params: props.error.params,
      details: props.error.details,
    },
    null,
    2,
  ),
)

// --- Copy -----------------------------------------------------------------

// The shared extraction (./ui/useCopy, the M5 review's landing): this
// component is its first consumer — the 2.5 s revert is UI-011's own
// number, kept exactly as the pre-extraction behavior.
const { state: copyState, copy: copyEnvelope } = useCopyFeedback(2500)
</script>

<template>
  <div class="app-error">
    <!-- role=alert on the message cluster only: the disclosure and the
         copy feedback are tools, not part of the announced error, and a
         live region nested in another live region re-announces
         unpredictably. -->
    <div role="alert" class="message">
      <!-- Every line below takes the parity pair (D-492, the
           `<time>`-fact shape): bare block text exposes empty nodes on
           the WebKitGTK bridge (D-485 fact 3), so this role=alert
           region would announce an empty shell — the visually-hidden
           span carries each block's full text as its name, the visible
           twin is aria-hidden so a healthy engine reads it once. -->
      <p v-if="context" class="context">
        <span class="visually-hidden">{{ context }}</span>
        <span aria-hidden="true">{{ context }}</span>
      </p>
      <p class="title">
        <span class="icon" aria-hidden="true">⚠</span>
        <span class="visually-hidden">{{ title }}</span>
        <span aria-hidden="true">{{ title }}</span>
      </p>
      <dl class="facts">
        <template v-if="whereText !== null">
          <dt>
            <span class="visually-hidden">{{ t('errors.where.label') }}</span>
            <span aria-hidden="true">{{ t('errors.where.label') }}</span>
          </dt>
          <dd>
            <span class="visually-hidden">{{ whereText }}</span>
            <span aria-hidden="true">{{ whereText }}</span>
          </dd>
        </template>
        <dt>
          <span class="visually-hidden">{{ t('errors.why.label') }}</span>
          <span aria-hidden="true">{{ t('errors.why.label') }}</span>
        </dt>
        <dd>
          <span class="visually-hidden">{{ whyText }}</span>
          <span aria-hidden="true"
            ><code>{{ whyText }}</code></span
          >
        </dd>
        <!-- The composed BKP-005 line of a backup failure (the backups
             folder path and the cause, D-363): verbatim, its own row. -->
        <template v-if="causeText !== null">
          <dt>
            <span class="visually-hidden">{{ t('errors.cause.label') }}</span>
            <span aria-hidden="true">{{ t('errors.cause.label') }}</span>
          </dt>
          <dd class="cause">
            <span class="visually-hidden">{{ causeText }}</span>
            <span aria-hidden="true">{{ causeText }}</span>
          </dd>
        </template>
        <dt>
          <span class="visually-hidden">{{ t('errors.actions.label') }}</span>
          <span aria-hidden="true">{{ t('errors.actions.label') }}</span>
        </dt>
        <dd>
          <span class="visually-hidden">{{ actionText }}</span>
          <span aria-hidden="true">{{ actionText }}</span>
        </dd>
      </dl>
      <!-- The no-write reassurance (BKP-005/S10, D-363): stated, not
           implied — inside the alert region so it announces with the
           message. -->
      <p v-if="noChangesKey !== null" class="no-changes">
        <span class="visually-hidden">{{ t(noChangesKey) }}</span>
        <span aria-hidden="true">{{ t(noChangesKey) }}</span>
      </p>
    </div>
    <details class="envelope-details">
      <summary>{{ t('errors.details.summary') }}</summary>
      <pre class="envelope">{{ envelope }}</pre>
      <button type="button" class="copy" @click="copyEnvelope(envelope)">
        {{
          copyState === 'copied'
            ? t('errors.details.copied')
            : copyState === 'failed'
              ? t('errors.details.copyFailed')
              : t('errors.details.copy')
        }}
      </button>
    </details>
    <span role="status" class="visually-hidden">
      {{
        copyState === 'copied'
          ? t('errors.details.copiedAnnouncement')
          : copyState === 'failed'
            ? t('errors.details.copyFailedAnnouncement')
            : ''
      }}
    </span>
  </div>
</template>

<style scoped>
/* The danger pair rides the theme tokens (T-449, D-400): the frame is
   --danger, the field the house soft-danger surface — the same mix the
   op badges and the sync/scan/history error surfaces use (activity.css,
   sync-summary.css …). Both adapt to the dark theme through the tokens
   (the data-theme attribute and the pre-JS media fallback), so no
   media-query override exists for them here. */
.app-error {
  border: 1px solid var(--danger);
  border-left-width: 4px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--danger) 10%, var(--surface));
  padding: 0.75rem 1rem;
  text-align: left;
  max-width: 60ch;
}

.context {
  margin: 0 0 0.25rem;
  opacity: 0.7;
}

.title {
  margin: 0 0 0.5rem;
  font-weight: 600;
}

.icon {
  margin-right: 0.25rem;
}

.facts {
  margin: 0 0 0.5rem;
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 0.125rem 0.75rem;
}

.facts dt {
  opacity: 0.7;
}

.facts dd {
  margin: 0;
  overflow-wrap: anywhere;
}

/* The composed BKP-005 line (T-204): long machine prose — keep it
   readable beside the short code row above. */
.facts dd.cause {
  white-space: pre-line;
}

/* The no-write reassurance (T-204): a calm, distinct line under the
   facts — the "nothing was damaged" fact the user scans for. */
.no-changes {
  margin: 0 0 0.5rem;
  color: #15803d;
}

.facts code {
  font-size: 0.9em;
}

.envelope-details summary {
  cursor: pointer;
}

.envelope {
  margin: 0.5rem 0;
  padding: 0.5rem;
  background: #f3f4f6;
  border-radius: 4px;
  font-size: 0.85rem;
  overflow-x: auto;
}

.copy {
  min-height: 24px;
  padding: 0.25rem 0.75rem;
  border: 1px solid var(--danger);
  border-radius: 6px;
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.copy:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}

/* Screen-reader-only live region (announces the copy feedback). */
.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  border: 0;
  clip: rect(0 0 0 0);
  clip-path: inset(50%);
  overflow: hidden;
  white-space: nowrap;
}

@media (prefers-color-scheme: dark) {
  .no-changes {
    color: #4ade80;
  }

  .envelope {
    background: #1f1f1f;
  }
}
</style>
