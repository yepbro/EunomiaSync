// The i18n setup (T-142, spec UI-020; the per-feature split ruled in
// D-207 ruling 3): one vue-i18n instance in Composition API mode
// (`legacy: false`), one message catalog per locale. TEMPORARY SHAPE —
// during the frontend skeleton work the texts live in per-feature
// files under `src/locales/en/<feature>.json` (today `shell.json` for
// the main-window shell, `matrix.json` for the matrix family,
// `library.json` for the library family, `recovery.json` for the
// §10 recovery-mode screen (T-219), `startup.json` for the other
// §10 startup-refusal screens (T-220) and `dev.json` for the
// DEV-only gallery) and are merged into the one catalog here at load
// time; the base `src/locales/en.json` keeps its T-142 content
// untouched. When the skeleton phase ends, the per-feature files are
// merged back into a single `en.json` and this header's note goes
// away. Today: `shell.json` (the main-window shell), `matrix.json`
// (the matrix family), `library.json` (the library family),
// `projects.json` (the projects family, T-366), `sync.json`,
// `settings.json`, `activity.json`, `help.json`, `about.json`
// (the service screens, T-367), `recovery.json` (the recovery-mode
// screen, T-219), `startup.json` (the other startup-refusal screens,
// T-220) and `dev.json` (the DEV-only gallery).
// Key convention (UI-020's `project.settings.title` example): a nested
// namespace per UI feature (`app.*` for the base catalog, `shell.*`
// for the main-window shell, `dev.*` for the gallery, later
// `project.*`, `library.*`, …), reached as a dotted path through
// `t('shell.toolbar.showHidden')`. The feature namespaces do not
// overlap, so the merge is a plain spread.
//
// Pluralization uses vue-i18n's pipe-separated plural forms — the
// CLDR plural-rule message format vue-i18n ships ("ICU plurals" in
// UI-020's wording), e.g. `sync.counter`; counts interpolate
// through the composer's `n()` so numbers format per locale.
//
// Enforcement: user-visible raw text in templates is banned by the
// `eunomia/no-raw-ui-text` ESLint rule (see `./no-raw-ui-text.ts` and
// eslint.config.js) — every UI string goes through a key here. Key
// typos are caught on two independent gates: the catalog-coverage test
// in `./i18n.spec.ts` checks every `t('…')` LITERAL and every static
// `context-key="…"` ATTRIBUTE literal in `.vue` files against the
// MERGED catalog this module builds, and the `CatalogKey` type below
// turns any TABLE-passed key (`t(table[member])`, invisible
// to a literal scan) into a `vue-tsc` error when it does not exist.
// The `MessageSchema` generic feeds vue-i18n's key AUTOCOMPLETE only —
// its `t()` accepts any string, so the generic alone rejects nothing.

import { createI18n } from 'vue-i18n'
import en from '../locales/en.json'
import shell from '../locales/en/shell.json'
import matrix from '../locales/en/matrix.json'
import library from '../locales/en/library.json'
import projects from '../locales/en/projects.json'
import sync from '../locales/en/sync.json'
import settings from '../locales/en/settings.json'
import activity from '../locales/en/activity.json'
import help from '../locales/en/help.json'
import about from '../locales/en/about.json'
import recovery from '../locales/en/recovery.json'
import startup from '../locales/en/startup.json'
import dev from '../locales/en/dev.json'

// The dev namespace serves only the DEV-only gallery (T-363): the
// statically-replaced `import.meta.env.DEV` guard makes the dev.json
// import dead code in a production build, so its strings stay out of
// the bundle with the gallery itself (the dist/ grep is the proof).
const devMessages = import.meta.env.DEV ? dev : {}

/** The merged English catalog: the base file plus the per-feature files. */
const catalog = {
  ...en,
  ...shell,
  ...matrix,
  ...library,
  ...projects,
  ...sync,
  ...settings,
  ...activity,
  ...help,
  ...about,
  ...recovery,
  ...startup,
  ...devMessages,
}

/** The message catalog type: nested feature namespaces, string leaves. */
export type MessageSchema = typeof catalog

/**
 * Every dotted key path of the merged catalog, e.g.
 * `shell.toolbar.showHidden`. The compile-time half of the typo gate
 * (the runtime half is the catalog-coverage test in ./i18n.spec.ts):
 * a table of keys typed `satisfies Record<Enum, CatalogKey>` fails
 * `vue-tsc` on a typo or a renamed key — the regular scan only sees
 * string literals. The distribution keeps the type a real union even
 * though the DEV guard makes `devMessages` a two-arm union, so the
 * dev.* paths stay part of the key set in development.
 */
type DotPaths<T> = T extends object
  ? { [K in keyof T & string]: T[K] extends string ? K : `${K}.${DotPaths<T[K]>}` }[keyof T &
      string]
  : never

/** The catalog's dotted key paths; built from MessageSchema by DotPaths. */
export type CatalogKey = DotPaths<MessageSchema>

/** The app's single locale (message catalogs under `src/locales/`). */
export type AppLocale = 'en'

/**
 * The one vue-i18n instance. Composition API mode only (`legacy: false`):
 * components use `useI18n()`; the global `$t` injection is not relied on.
 *
 * `warnHtmlInMessage: 'off'` is an audited choice, not an oversight: the
 * catalog legitimately carries HTML-SHAPED literals that are spec data —
 * the D-19 sync-area markers (`<!-- EUNOMIASYNC:BEGIN -->`) and the
 * `<STEM>.project.md` token — and vue-i18n's dev warning would fire on
 * every render of the settings window's scheme texts. The XSS surface
 * the warning guards (translating into `v-html`) does not exist: the
 * catalog is shipped and reviewed, every message renders through text
 * interpolation or i18n-t slots, and the repo's single `v-html` is
 * MarkdownPreview's sanitized backend HTML (no catalog string reaches
 * it).
 */
export const i18n = createI18n<[MessageSchema], AppLocale>({
  legacy: false,
  locale: 'en',
  fallbackLocale: 'en',
  warnHtmlInMessage: 'off',
  messages: { en: catalog },
})
