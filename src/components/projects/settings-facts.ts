// The "Project settings" window's data model (T-160, PRJ-008/009/011/
// 021, §6.9): the payload's project facts as a view-model over the REAL
// wire facts, the form draft, the §6.9 client validators, and the two
// payload mappers — the add flow's answer (settingsFactsFromAdded, the
// App.vue opener's source, D-285's seam) and the per-entity read
// (settingsFactsFromGet, the pencil's arm, T-511/D-453).
//
// PURE TypeScript — no Vue imports: the dialog wraps the draft in
// `reactive()`, the tabs render it through `defineModel`s. The backend
// remains the §6.9 authority: these validators are the modal's live
// gate (the same arms the command enforces), and a wire refusal —
// `E_VALIDATION` — still renders in the window's error region when a
// stale or drifted send slips past.
//
// The read for an arbitrary project's settings EXISTS on the wire
// since T-382 (`project_get`, D-293 — the prefill field set, nested
// extras); D-201's read-surface follow-up is closed. The facts' second
// PRODUCER — the column-header pencil's payload — is live since T-511:
// the actions layer's openSettings arm reads the row through
// `projectGet` and builds the payload through settingsFactsFromGet
// below (D-304 reading 6's recorded follow-up, closed with the caller).
// Today the payload is built by the add flow's opener
// (AddedProjectWire carries every fact), by the pencil's arm (the
// per-entity read), and by the DEV showcase (the seed's demo rows).

import type { CatalogKey } from '../../i18n'
import { formatDateTime } from '../../date'
import type { AddedProjectWire, ProjectGetResultWire } from '../../ipc/contract'
import { PROJECT_COLORS, type ProjectColor } from '../../lib/project-colors'
import type { ExtraFilePosition, ProjectOrigin, ProjectScheme } from '../../stores/projects/types'

// ---------------------------------------------------------------------------
// The §6.9 bounds — the TS mirrors of the backend's private constants
// (T-681, D-590).
//
// The numbers ARE the backend's: §6.9's enforcement lives in
// crates/eunomia-core/src/project_validators.rs as the PRIVATE
// NAME_LIMIT/LABEL_LIMIT/DESCRIPTION_LIMIT (D-571 reading 1 — no
// Rust consumer outside this module), and a TS surface cannot import
// a Rust const, so each constant below is a CONSCIOUS duplicate,
// pinned equal to its Rust twin by settings-facts.spec.ts's parity
// pin. The limit is the constant, not a second spelling: change both
// or neither.
// ---------------------------------------------------------------------------

/** The name's length limit (§6.9: "1–100 characters after trimming spaces"). */
export const NAME_LIMIT = 100

/** The label's total-length limit, spaces included (§6.9: "1–6 visible characters, case is kept"). */
export const LABEL_LIMIT = 6

/** The description's length limit (§6.9: "up to 1000 characters"). */
export const DESCRIPTION_LIMIT = 1000

// ---------------------------------------------------------------------------
// The view-model the window's payload carries (the app-dialogs contract).
// ---------------------------------------------------------------------------

/**
 * The project facts the settings window shows and edits (T-160). The
 * `color` is the stored DB-040 MEMBER (the wire's own vocabulary, the
 * typed twin in src/lib/project-colors) — never a hex: the theme-aware
 * rendering resolves `var(--proj-<member>)`, and the demo seed's hexes
 * map through the member table in the DEV showcase alone. `syncedAt`
 * is the display stamp (formatted at the mapping through src/date;
 * UI-020's local time with the zone), null before the first sync
 * (OUT-020).
 */
export type ProjectSettingsFacts = {
  /** The row id — the save's address (`project_update`'s patch). */
  readonly id: string
  readonly name: string
  /** The short uppercase column label (DB-042's 1–6 visible characters). */
  readonly label: string
  readonly color: ProjectColor
  readonly description: string
  /** Absolute path of the target repository — a read-only fact. */
  readonly path: string
  readonly origin: ProjectOrigin
  readonly scheme: ProjectScheme
  readonly baseFile: string
  readonly extraLocal: boolean
  readonly extraLocalPos: ExtraFilePosition
  readonly extraProject: boolean
  readonly extraProjectPos: ExtraFilePosition
  readonly syncedAt: string | null
}

/**
 * The form's editable state — what the dialog's draft tracks while the
 * window is open. Plain (non-readonly) fields by design: the draft is
 * the mutation surface; the facts stay untouched behind it.
 */
export type SettingsDraft = {
  name: string
  label: string
  color: ProjectColor
  description: string
  scheme: ProjectScheme
  baseFile: string
  extraLocal: boolean
  extraLocalPos: ExtraFilePosition
  extraProject: boolean
  extraProjectPos: ExtraFilePosition
}

/** Seeds the draft from the opening facts (every opening is a fresh mount). */
export function draftOf(facts: ProjectSettingsFacts): SettingsDraft {
  return {
    name: facts.name,
    label: facts.label,
    color: facts.color,
    description: facts.description,
    scheme: facts.scheme,
    baseFile: facts.baseFile,
    extraLocal: facts.extraLocal,
    extraLocalPos: facts.extraLocalPos,
    extraProject: facts.extraProject,
    extraProjectPos: facts.extraProjectPos,
  }
}

/**
 * The scheme block's value (T-161, the 2026-11-26 architecture
 * review's M3 ruling): the six sync-settings fields as ONE object, the
 * `SchemeFields.vue` v-model contract shared by the project settings
 * and the defaults section (T-206). Structurally a slice of
 * `SettingsDraft`/`ProjectSettingsFacts` — the dialog folds the whole
 * object back into its draft, a defaults surface would hold it as its
 * own state.
 */
export type SchemeFieldsValue = {
  scheme: ProjectScheme
  baseFile: string
  extraLocal: boolean
  extraLocalPos: ExtraFilePosition
  extraProject: boolean
  extraProjectPos: ExtraFilePosition
}

/**
 * The extra files' names derived from the base file (D-20: the names
 * depend on the stem — `<STEM>.local.md` and `<STEM>.project.md`).
 * PURE — the block's rendered labels, its hint slots and scheme C's
 * snippet all read it, so the derivation lives in one tested place
 * for both consumers of the shared block: the project settings and
 * the Settings window's Defaults section, which mounts this block
 * since T-206 (D-304 reading 6's follow-up closed there; D-317).
 * The stem strips ONE trailing `.md` (case-sensitive: `NOTES.MD` keeps
 * its extension — the demo's stemOf behavior, byte-identical).
 */
export function extraFileNames(baseFile: string): { local: string; project: string } {
  const stem = baseFile.replace(/\.md$/, '')
  return { local: `${stem}.local.md`, project: `${stem}.project.md` }
}

/** The §6.9 file-name row's closed list (D-03): "a value from the list". */
export const PROJECT_BASE_FILES = ['AGENTS.md', 'CLAUDE.md'] as const

/** The D-19 marker pair (scheme B's sync area), each on its own line. */
export const PROJECT_MARKERS = {
  begin: '<!-- EUNOMIASYNC:BEGIN -->',
  end: '<!-- EUNOMIASYNC:END -->',
} as const

/**
 * Scheme B's copyable block: the two markers, each on its own line
 * (D-19's "one pair, each on its own line" — LF-separated; the app
 * never inserts them itself, the user pastes the block by hand).
 */
export function markerBlock(): string {
  return `${PROJECT_MARKERS.begin}\n${PROJECT_MARKERS.end}`
}

// ---------------------------------------------------------------------------
// The added-project mapper (App.vue's opener source).
// ---------------------------------------------------------------------------

/**
 * Narrows one of the answer's plain-string fields into its closed
 * vocabulary, throwing on a literal outside it — the sync mappers'
 * honesty rule: a vocabulary drift is a wire lie, and a wire lie must
 * not render as garbage. The drift arm's message is class-only (rule
 * 8): the offending literal is by definition NOT a vocabulary word,
 * so it never interpolates — the message names the field class
 * (`what`), and the vocabulary itself is the call's second argument
 * (the locator).
 */
function narrow<V extends string>(raw: string, vocabulary: readonly V[], what: string): V {
  const member = vocabulary.find((candidate) => candidate === raw)
  if (member === undefined) {
    throw new Error(`the added-project answer carries an unknown ${what}`)
  }
  return member
}

const ORIGINS: readonly ProjectOrigin[] = ['manual', 'scan']
const SCHEMES: readonly ProjectScheme[] = ['A', 'B', 'C']
const POSITIONS: readonly ExtraFilePosition[] = ['start', 'end']

/**
 * Maps the add flow's `AddedProject` answer onto the settings window's
 * facts — the S1 tail's payload (D-285: the opener lands with the
 * settings card). The wire answer IS the created row's stored truth:
 * the color arrives as the palette member, `added_via`/scheme/
 * `base_name`/the extra-file options carry the row's §6.2 defaults.
 * The description is the empty constant (the add flow collects none —
 * the bindings' `project_add_manual` contract), and the stamp is null:
 * a project added seconds ago has never synced (OUT-020) — the wire
 * answer carries no stamp to format.
 */
export function settingsFactsFromAdded(added: AddedProjectWire): ProjectSettingsFacts {
  return {
    id: added.id,
    name: added.name,
    label: added.label,
    color: narrow(added.color, PROJECT_COLORS, 'palette color'),
    description: '',
    path: added.path,
    origin: narrow(added.added_via, ORIGINS, 'added_via'),
    scheme: narrow(added.scheme, SCHEMES, 'scheme'),
    baseFile: narrow(added.base_name, PROJECT_BASE_FILES, 'base_name'),
    extraLocal: added.extra_local_enabled,
    extraLocalPos: narrow(added.extra_local_position, POSITIONS, 'extra_local_position'),
    extraProject: added.extra_project_enabled,
    extraProjectPos: narrow(added.extra_project_position, POSITIONS, 'extra_project_position'),
    syncedAt: null,
  }
}

// ---------------------------------------------------------------------------
// The per-entity read mapper (the pencil's payload, T-511 — D-304
// reading 6's recorded follow-up).
// ---------------------------------------------------------------------------

/**
 * Maps the `project_get` answer onto the settings window's facts — the
 * column-header pencil's payload (the actions layer's openSettings arm
 * reads the row, this builds the window's input). The read IS the
 * stored row's truth: the §6.9 editable fields, the read-only
 * path/added_via facts, the PRJ-012 write configuration in the
 * nested-extra member shape (enabled + position per file — member-
 * compatible with the patch by D-293 reading 3), and the PRJ-008 stamp.
 * The stamp formats at the mapping through src/date (the boundary
 * rule), null before the first sync (OUT-020) — the same idiom the
 * store's column mapper uses. The vocabulary fields narrow through the
 * same throwing guard the added-project mapper uses: a wire lie must
 * not render as garbage. The answer's `state` is NOT carried — the
 * caller gates on it before opening (the settings window edits an
 * ACTIVE row; a stale pencil on a since-archived column stays inert),
 * and `archived_at` is the archived window's own fact (D-446).
 */
export function settingsFactsFromGet(answer: ProjectGetResultWire): ProjectSettingsFacts {
  return {
    id: answer.id,
    name: answer.name,
    label: answer.label,
    color: narrow(answer.color, PROJECT_COLORS, 'palette color'),
    description: answer.description,
    path: answer.path,
    origin: narrow(answer.added_via, ORIGINS, 'added_via'),
    scheme: narrow(answer.scheme, SCHEMES, 'scheme'),
    baseFile: narrow(answer.base_name, PROJECT_BASE_FILES, 'base_name'),
    extraLocal: answer.extra_local.enabled,
    extraLocalPos: narrow(answer.extra_local.position, POSITIONS, 'extra_local_position'),
    extraProject: answer.extra_project.enabled,
    extraProjectPos: narrow(answer.extra_project.position, POSITIONS, 'extra_project_position'),
    syncedAt:
      answer.last_synced_at === null || answer.last_synced_at === undefined
        ? null
        : formatDateTime(answer.last_synced_at),
  }
}

// ---------------------------------------------------------------------------
// The §6.9 client validators — the command's own arms as live gates.
//
// The character classes mirror the backend's `char` predicates exactly
// (the mock twins document the two JS divergences, ipc/mock/commands.ts
// validators block): Rust's `char::is_whitespace` is Unicode
// White_Space — NARROWER than JS `/\s/`, which adds U+FEFF — and
// `char::is_control` is the Cc blocks U+0000–001F and U+007F–009F.
// Trimming with `String.prototype.trim` would strip the BOM the backend
// keeps, so the trim walks the Rust set explicitly. Counts are code
// points (`Array.from`), not UTF-16 units — the §6.9 limits govern
// characters.
// ---------------------------------------------------------------------------

/** Unicode White_Space — Rust `char::is_whitespace`'s exact set. */
function isRustWhitespace(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0
  return (
    (code >= 0x09 && code <= 0x0d) ||
    code === 0x20 ||
    code === 0x85 ||
    code === 0xa0 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000
  )
}

/** Unicode Cc — Rust `char::is_control`'s exact set. */
function isControlCharacter(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0
  return code <= 0x1f || (code >= 0x7f && code <= 0x9f)
}

/** The core validator's `is_visible` twin: neither Cc nor White_Space. */
function isVisibleCharacter(ch: string): boolean {
  return !isControlCharacter(ch) && !isRustWhitespace(ch)
}

/** Trims the Rust whitespace set from both ends (never `.trim()`). */
function trimRustWhitespace(text: string): string {
  let start = 0
  let end = text.length
  while (start < end && isRustWhitespace(text[start] ?? '')) start++
  while (end > start && isRustWhitespace(text[end - 1] ?? '')) end--
  return text.slice(start, end)
}

/**
 * The name's live verdict, in the command's OWN arm order (the mock's
 * documented twin, and the Rust validator's): the trimmed form's
 * length first (`errName` when empty or past NAME_LIMIT code points —
 * §6.9's 1–100-after-trimming; the limit is the constant, not a
 * second spelling), then the NUL refusal on that form
 * (`errNameNul` — the name row's extension, §6.9's closing note). The
 * trimmed form is what the backend stores, so the bounds read it.
 */
export function validateSettingsName(name: string): CatalogKey | null {
  const trimmed = trimRustWhitespace(name)
  const characters = Array.from(trimmed)
  if (characters.length === 0) return 'projects.settings.errName'
  if (characters.length > NAME_LIMIT) return 'projects.settings.errName'
  if (characters.some((ch) => ch === '\0')) return 'projects.settings.errNameNul'
  return null
}

/**
 * The label's live verdict: `errLabel` past LABEL_LIMIT characters or
 * without a single visible one (§6.9's 1–6 visible characters, case
 * kept — the backend stores the input as-is; the limit is the
 * constant, not a second spelling), `errLabelBadChar` when a control
 * character rides along (a paste can bring one; it cannot be stored).
 */
export function validateSettingsLabel(label: string): CatalogKey | null {
  const characters = Array.from(label)
  if (characters.length > LABEL_LIMIT) return 'projects.settings.errLabel'
  if (!characters.some(isVisibleCharacter)) return 'projects.settings.errLabel'
  if (characters.some(isControlCharacter)) return 'projects.settings.errLabelBadChar'
  return null
}

/**
 * The description's stored truth (§6.9's own exception): a NUL is
 * stripped SILENTLY before the length is checked — the user's visible
 * text is kept, that invisible byte is not. The counter renders this
 * number, and the verdict measures it: `errDescription` past
 * DESCRIPTION_LIMIT code points (the limit is the constant, not a
 * second spelling).
 */
export function descriptionLength(description: string): number {
  return Array.from(description.split('\0').join('')).length
}

export function validateSettingsDescription(description: string): CatalogKey | null {
  return descriptionLength(description) > DESCRIPTION_LIMIT
    ? 'projects.settings.errDescription'
    : null
}

/**
 * The duplicate-name warning's comparison (§6.9: "Duplicates are
 * allowed with a warning"; D-201 point 2: saved, never refused): the
 * trimmed, case-folded forms — the stored names are already trimmed,
 * the draft's is not, and the fold follows the library's
 * visible-duplicate convention so `MyProject` warns against a stored
 * `myproject`. A warning may over-report; it must never under-report.
 */
export function sameProjectName(a: string, b: string): boolean {
  return trimRustWhitespace(a).toLowerCase() === trimRustWhitespace(b).toLowerCase()
}
