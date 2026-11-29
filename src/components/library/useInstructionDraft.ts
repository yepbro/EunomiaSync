// The instruction editor's window-local draft (T-192, the R5 ruling):
// ONE composable owning the live drafts — the instruction name, the
// selected variant's name and text — their stored baselines, the
// unsaved-changes verdict over the two, and the §6.9 live validation
// the LIB-002 sentence demands ("validation is inline and live").
// WINDOW-LOCAL on purpose (the R5 ruling; D-290 reading 3's recorded
// follow-up): the drafts are one open editor's state, not library
// facts — the store stays the stored facts' single owner and never
// holds a draft.
//
// The verdicts mark the fields (aria-invalid + the rule text) as the
// user types; they never gate the send — the backend remains the §6.9
// save authority (D-296 reading 3), and a refusal that slipped past
// the live state maps back to its field through `refusalToFieldError`
// below (the envelope's own `params.field` vocabulary). The mirror
// primitives the verdicts read live in ./variant-text.ts (the mock
// twins, byte-identical, source-pinned).
//
// The verdict ARMS are shared beyond this composable: the exported
// `instructionNameVerdict`/`variantNameVerdict`/`variantTextVerdict`
// are the create-instruction dialog's live marking too (T-185/D-309
// reading 3) — one fact (the validator's own order) one place.
//
// The baselines re-key with the stored truth: the dialog re-keys the
// name drafts from the store row on every fold, and the text baseline
// rides the selection fetch (and the post-save re-fetch) — so isDirty
// answers "would closing lose what the field shows" (D-296 reading 5,
// verbatim comparison: a trailing space or a pasted CRLF is an
// unsaved difference even though the backend would fold it away).
import { computed, ref } from 'vue'
import type { AppErrorWire } from '../../ipc'
import type { CatalogKey } from '../../i18n'
import {
  asciiFold,
  countCodePoints,
  findReservedLine,
  firstNameOffense,
  rustTrim,
} from './variant-text'

/** The §6.9 length limits the two name fields live under (§6.9: the
 * instruction name "1–200 characters, one line", the variant name
 * "1–100 characters"). */
const INSTRUCTION_NAME_LIMIT = 200
const VARIANT_NAME_LIMIT = 100

/**
 * One field error as the rendering site consumes it: the UI's own
 * message key (never the backend's `reason` prose — NFR-006) and the
 * measured facts that interpolate into it.
 */
export type FieldMessage = {
  readonly key: CatalogKey
  readonly params: Record<string, string>
}

/** One field's live verdict: the failed rule's message, or null when
 * the draft is legal. */
export type DraftFieldVerdict = FieldMessage | null

/** The three fields' verdicts, in the editor's own field order. */
export type DraftVerdicts = {
  readonly instructionName: DraftFieldVerdict
  readonly variantName: DraftFieldVerdict
  readonly text: DraftFieldVerdict
}

/** The uniqueness clauses' context: the names the draft must not
 * collide with, EXCLUDING the edited entity's own (the backend's
 * `exceptId` shape) — the dialog derives both from the store row. */
export type DraftRuleContext = {
  /** The visible instructions' titles, the edited row excluded. */
  readonly instructionNames: readonly string[]
  /** The instruction's active variants' names, the selected row
   * excluded. */
  readonly variantNames: readonly string[]
}

const message = (key: CatalogKey, params: Record<string, string> = {}): FieldMessage => ({
  key,
  params,
})

/**
 * The SHARED §6.9 verdict arms (D-309 reading 3): the backend
 * validator's own order — the field rules before the uniqueness
 * clause — lives in the private `nameVerdict`/`variantTextVerdict`
 * below, and the editor's `validate` is not its only consumer: the
 * create-instruction dialog (T-185) marks its name and text drafts
 * with the SAME arms through the exported wrappers. The wrappers
 * carry the message keys INSIDE (the create dialog passes no keys —
 * the same rules render the same words); the uniqueness contexts are
 * the CALLER's: the editor excludes the edited row from its lists
 * (§6.9 "unique among visible instructions" reads the OTHER rows),
 * the create dialog passes every visible title (a create collides
 * with all of them — the demo's `editedRow = null` twin).
 */

/**
 * The §6.9 instruction-name verdict over one draft against the other
 * visible instructions' titles (the create dialog's context is every
 * visible title — no self-exclusion to make).
 */
export function instructionNameVerdict(
  draft: string,
  otherVisibleNames: readonly string[],
): DraftFieldVerdict {
  // The wanted form computed once (the mock's visibleNameTaken shape)
  // — not re-trimmed and re-folded per visible name on every keystroke.
  const wanted = asciiFold(rustTrim(draft))
  const duplicate = otherVisibleNames.some((name) => asciiFold(name) === wanted)
  return nameVerdict(
    draft,
    INSTRUCTION_NAME_LIMIT,
    'library.editor.errInstructionName',
    'library.editor.errInstructionNameLine',
    'library.editor.errInstructionNameNul',
    duplicate,
    'library.editor.errInstructionNameDuplicate',
  )
}

/**
 * The §6.9 variant-name verdict over one draft against the
 * instruction's other active variants' names (the editor's context
 * excludes the selected variant's own).
 */
export function variantNameVerdict(
  draft: string,
  siblingNames: readonly string[],
): DraftFieldVerdict {
  const wanted = asciiFold(rustTrim(draft))
  const duplicate = siblingNames.some((name) => asciiFold(name) === wanted)
  return nameVerdict(
    draft,
    VARIANT_NAME_LIMIT,
    'library.editor.errVariantName',
    'library.editor.errVariantNameLine',
    'library.editor.errVariantNameNul',
    duplicate,
    'library.editor.errVariantNameDuplicate',
  )
}

/**
 * The shared name-field verdict, in the backend validator's OWN order
 * (the field rules before the store query): the trimmed form's length
 * bounds first, then the first offending character (a line break or a
 * NUL), then the uniqueness clause. The trim is `rustTrim` — the
 * backend stores the trimmed form, so the bounds read it.
 */
function nameVerdict(
  draft: string,
  limit: number,
  errRange: CatalogKey,
  errLine: CatalogKey,
  errNul: CatalogKey,
  duplicate: boolean,
  errDuplicate: CatalogKey,
): DraftFieldVerdict {
  const trimmed = rustTrim(draft)
  const length = Array.from(trimmed).length
  if (length === 0 || length > limit) return message(errRange)
  const offense = firstNameOffense(trimmed)
  if (offense !== null) return message(offense.kind === 'nul' ? errNul : errLine)
  if (duplicate) return message(errDuplicate)
  return null
}

/**
 * The text field's live verdicts: the NUL rejection and the DB-016
 * reserved-marker marking (LIB-002's own "reserved markers from DB-016
 * mark the field aria-invalid") — over the same built-form walk the
 * envelope's line number is computed over, so the live marking and a
 * refusal agree on the line. Empty is legal (D-13) and the length
 * bound stays the field's own display (D-296 reading 6): the
 * composable adds the NUL and reserved-marker arms only, so one fact
 * has one display.
 *
 * The keystroke-path discipline (the D-262 standard the counter
 * already follows): the NUL arm is one `indexOf` scan, its measured
 * index a code-point walk over the prefix ONLY when a NUL exists, and
 * the marker walk runs only when the text can hold a marker at all —
 * the D-19 literals all carry `EUNOMIASYNC`, so a text without that
 * substring cannot classify, and the copy-split walk is skipped
 * instead of paid per keystroke.
 */
export function variantTextVerdict(text: string): DraftFieldVerdict {
  const nulAt = text.indexOf('\0')
  if (nulAt >= 0) {
    return message('library.editor.errTextNul', {
      index: String(countCodePoints(text.slice(0, nulAt))),
    })
  }
  if (text.includes('EUNOMIASYNC')) {
    const reserved = findReservedLine(text)
    if (reserved !== null) {
      return message('library.editor.errTextReserved', { line: String(reserved.line) })
    }
  }
  return null
}

/**
 * The editor's draft state: the three live fields, their stored
 * baselines, the unsaved-changes verdict, and the §6.9 live
 * validation. The dialog re-keys the baselines whenever the stored
 * truth moves (a fold, the selection fetch) — the drafts are the
 * user's, the baselines the store's.
 */
export function useInstructionDraft() {
  /** The instruction-name field's live draft. */
  const instructionName = ref('')
  /** The variant-name field's live draft (the selected variant's). */
  const variantName = ref('')
  /** The text field's live draft (the selected variant's body). */
  const text = ref('')

  // The stored truths the dirty comparison reads. The instruction and
  // variant names key off the store row (the dialog re-keys on every
  // fold); the text keys off the selection fetch — the tree carries
  // no content by design (D-187), so the baseline is the fetched
  // stored body.
  const instructionBaseline = ref('')
  const variantBaseline = ref('')
  const textBaseline = ref('')

  /** Re-keys the instruction-name draft AND its baseline to the
   * stored title (the opening and every rename fold). */
  function keyInstruction(title: string): void {
    instructionName.value = title
    instructionBaseline.value = title
  }

  /**
   * Re-keys BOTH variant drafts to a clean slate under the selection's
   * stored name: the name follows the row immediately; the text field
   * clears with its baseline until the fetch lands (D-290 reading 2's
   * clear-first posture — another variant's text must never show under
   * the new selection — with the baseline riding, so the transient
   * window reads clean, not dirty: the user typed nothing yet).
   */
  function keyVariant(name: string): void {
    variantName.value = name
    variantBaseline.value = name
    text.value = ''
    textBaseline.value = ''
  }

  /** Re-keys the text draft AND its baseline to the stored body (the
   * selection fetch's landing, the post-save re-fetch). */
  function keyText(content: string): void {
    text.value = content
    textBaseline.value = content
  }

  /**
   * Unsaved changes, verbatim (D-296 reading 5): any field whose draft
   * differs from its stored baseline — a trailing space or a pasted
   * CRLF included (the backend would fold it, but the field shows
   * something the stored bytes do not hold, and closing loses it).
   */
  const isDirty = computed(
    () =>
      instructionName.value !== instructionBaseline.value ||
      variantName.value !== variantBaseline.value ||
      text.value !== textBaseline.value,
  )

  /** The per-field dirty flags — the save's patch gates: a clean
   * field is never sent (the wire's `null` keeps the stored value),
   * so an unchanged field is never re-validated against a drifted
   * world. */
  const dirtyFields = computed(() => ({
    instructionName: instructionName.value !== instructionBaseline.value,
    variantName: variantName.value !== variantBaseline.value,
    text: text.value !== textBaseline.value,
  }))

  /**
   * The §6.9 live verdicts over the drafts (LIB-002's "validation is
   * inline and live"), in the backend's own arm order. The uniqueness
   * clauses fold ASCII-only (SQLite NOCASE's own comparison), so a
   * Unicode twin does not collide here exactly as it does not on the
   * wire.
   */
  function validate(context: DraftRuleContext): DraftVerdicts {
    return {
      instructionName: instructionNameVerdict(instructionName.value, context.instructionNames),
      variantName: variantNameVerdict(variantName.value, context.variantNames),
      text: variantTextVerdict(text.value),
    }
  }

  return {
    instructionName,
    variantName,
    text,
    isDirty,
    dirtyFields,
    keyInstruction,
    keyVariant,
    keyText,
    validate,
  }
}

// ---------------------------------------------------------------------------
// The save refusals' field mapping (D-296 reading 3)
// ---------------------------------------------------------------------------

/** The editor fields a refusal can be mapped onto. */
export type DraftField = 'instructionName' | 'variantName' | 'text'

/** A field-mapped refusal: the field it names plus the message. */
export type FieldRefusal = FieldMessage & { readonly field: DraftField }

/**
 * Maps one §7.10 refusal onto the editor field it names — the
 * envelope's `params.field` vocabulary, the backend's own field names:
 * `name` → the instruction name (the `instruction_update` shape),
 * `variant_name`/`variant_text` → the variant fields, and
 * `E_CONTENT_RESERVED` (always field `variant_text`) → the text field.
 * The message is keyed by the code and the measured params — the
 * variant-text length refusal carries `length`, the NUL refusal
 * `index`, the reserved line its 1-based `line` — never the backend's
 * prose. null = this refusal names no editor field (`id`, the custom
 * text, an unknown literal): the dialog surfaces it in BaseModal's
 * error region (UI-011).
 */
export function refusalToFieldError(error: AppErrorWire): FieldRefusal | null {
  const field = error.params['field']
  if (error.code === 'E_CONTENT_RESERVED') {
    if (field !== 'variant_text') return null
    return {
      field: 'text',
      key: 'library.editor.errTextReserved',
      params: { line: error.params['line'] ?? '' },
    }
  }
  if (error.code !== 'E_VALIDATION') return null
  if (field === 'name') {
    return { field: 'instructionName', ...message('library.editor.errInstructionName') }
  }
  if (field === 'variant_name') {
    return { field: 'variantName', ...message('library.editor.errVariantName') }
  }
  if (field === 'variant_text') {
    const length = error.params['length']
    if (length !== undefined) {
      return { field: 'text', ...message('library.editor.errTextLength', { length }) }
    }
    const index = error.params['index']
    if (index !== undefined) {
      return { field: 'text', ...message('library.editor.errTextNul', { index }) }
    }
    return { field: 'text', ...message('library.editor.errVariantText') }
  }
  return null
}
