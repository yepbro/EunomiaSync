/**
 * The variant text's counting contract (T-189, DB-006, §6.9): the
 * limit and its unit. §6.9's "up to 262,144 characters" counts
 * Unicode scalar values (code points) — the unit of the Rust
 * validators' `str::chars().count()` (crates/eunomia-core/src/
 * library_validators.rs module docs: "not bytes (`é` is one, not
 * two) and not graphemes (`e\\u{301}` is two, not one)") and of
 * SQLite's `length()` on TEXT, which the schema CHECK (§6.2
 * `length(content) <= 262144`) measures. JavaScript's
 * `String.prototype.length` counts UTF-16 code units instead (an
 * astral character is two), so the field counts through the string
 * iterator — the code-point walk that agrees with the validator and
 * the stored column.
 */

/** DB-006: "Variant text is up to 262,144 characters." The display
 * literal stays the i18n keys' "262,144" (the spec's own counter
 * format); this number is the comparison bound, and the over-limit
 * state fires only when the count is GREATER — 262,144 itself is
 * legal ("up to"), exactly as the validator rejects only above it. */
export const VARIANT_TEXT_LIMIT = 262_144

/**
 * The text's length in code points — the unit §6.9 validation and
 * the schema CHECK count (the module comment). Iterating the string
 * (the ES string iterator) steps one code point at a time, so an
 * astral character counts one and an "e" + combining accent counts
 * two — the validator's own pinned examples. A plain counter loop,
 * not `[...text].length`: the field recomputes on every input event
 * over a text that may hold the full 262,144 characters, and the
 * walk allocates no intermediate array or string copy (each step's
 * iterator-result object aside) — the stated complexity is linear in
 * the text's length, whatever the field holds: a multi-MB paste pays
 * one linear walk per input event, and the save-time validator is
 * the bound beyond the field's display duty.
 */
export function countCodePoints(text: string): number {
  let count = 0
  const iterator = text[Symbol.iterator]()
  while (!iterator.next().done) count += 1
  return count
}

/**
 * LIB-014/D-13's emptiness ("outputs no text"), decided by the build's
 * own oracle — ALG-002's `normalize::variant_text(content).is_empty()`.
 * This is the frontend mirror of that predicate, lifted from the mock
 * layer's `OUTPUTS_NO_TEXT` (the T-358 twin, byte-for-byte) into this
 * shared non-mock module: the mock layer must not enter the production
 * graph (the import-time flag fold drops it), and the editor's live
 * LIB-036 star gate needs the ORACLE's semantics for the typed draft —
 * a naive `draft === ''` would enable the star on a whitespace-only
 * body and walk the click into the backend's LIB-036 refusal (the D-290
 * reading). Stored state never passes through here: stored rows carry
 * the wire's own `is_empty` verdict (the tree's inline flag), and the
 * one recorded boundary of this mirror — a lone CR behind a BOM reads
 * not-empty where the backend answers empty (reachable only through
 * import or older databases; the stores fold CRLF on save) — rides
 * along from D-269 reading 4.
 */
const OUTPUTS_NO_TEXT = /^(\u{FEFF}|[ \t\f\r ]*\n)*[ \t\f\r ]*$/u

export function outputsNoText(content: string): boolean {
  return OUTPUTS_NO_TEXT.test(content)
}

// ---------------------------------------------------------------------------
// The §6.9 name-field mirrors (T-192): the backend validator's own
// primitives, lifted from the mock layer's twins BYTE-IDENTICALLY (the
// OUTPUTS_NO_TEXT pattern above — a source-scan pin in the dialog spec
// ties each lift to its mock twin, so a drift edits the pin, not the
// semantics). The mock layer must not enter the production graph; the
// editor's live verdicts (useInstructionDraft's validate) need the
// validator's exact character classes, or a legal draft would be
// marked invalid the backend would accept — the D-269 NBSP lesson, name
// edition: JS `trim` strips the BOM U+FEFF that Rust's `str::trim`
// keeps, and keeps U+0085 that Rust strips.
// ---------------------------------------------------------------------------

/** Rust `str::trim()`'s character class, not JavaScript's: the Unicode
 * `White_Space` set — which includes U+0085 (JS `trim` keeps it) and
 * excludes the BOM U+FEFF (JS `trim` removes it). The editor's live
 * verdicts must trim exactly like the validator's, or padded-legal
 * drafts would be marked the backend would store differently. */
const RUST_TRIM =
  '[\\t\\n\\u000B\\u000C\\r \\u0085\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000]'
const RUST_TRIM_RE = new RegExp(`^${RUST_TRIM}+|${RUST_TRIM}+$`, 'g')

/** Rust `str::trim()`'s exact behavior, for the live §6.9 name rules. */
export function rustTrim(value: string): string {
  return value.replace(RUST_TRIM_RE, '')
}

/** SQLite NOCASE's ASCII-only fold — the uniqueness clauses' own
 * comparison ("unique among visible instructions / within the
 * instruction, case-insensitive"). A Unicode twin (É/é) must NOT
 * collide here: the backend's store query folds ASCII letters only, so
 * marking it would reject a draft the backend saves. */
export const asciiFold = (value: string): string => value.replace(/[A-Z]/g, (c) => c.toLowerCase())

/** The shared name scan's twin: the FIRST offending character of a
 * trimmed name — a NUL or a line break (`\n`, `\r`), whichever comes
 * first — with its code-point index and the character's stable name,
 * so `"a\0b\nc"` answers NUL at index 1 like the backend, not the
 * break at index 3. */
export function firstNameOffense(trimmed: string): {
  index: number
  kind: 'break' | 'nul'
  character: string
} | null {
  const characters = Array.from(trimmed)
  for (let index = 0; index < characters.length; index++) {
    const character = characters[index] as string
    if (character === '\0') return { index, kind: 'nul', character: 'NUL' }
    if (character === '\n' || character === '\r') {
      return { index, kind: 'break', character: character === '\n' ? 'LF' : 'CR' }
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// The DB-016 reserved-line walk's twin (T-192): the same scan the
// envelope's `line` number is computed over — the BUILT form (the
// CRLF/lone-CR fold and the leading-edge BOM/blank-line drop), each
// line equal to a D-19 literal modulo ASCII space/tab padding. The
// live `aria-invalid` marking must agree with the refusal's line
// number, so the walk lifts whole — including the trailing ASCII
// trim, the short-escape spelling the `no-control-regex` rule
// tolerates (`\v`/`\f`, not their `\u`-escape spellings).
// ---------------------------------------------------------------------------

const BEGIN_MARKER = '<!-- EUNOMIASYNC:BEGIN -->'
const END_MARKER = '<!-- EUNOMIASYNC:END -->'

/** The ALG-002 built form's line structure: the CRLF/lone-CR split and
 * the leading edge — the BOM run and the empty lines dropped in
 * interleaved fixed-point passes (a BOM after a blank line is still
 * leading). */
function splitBuiltForm(text: string): string[] {
  const lines = text.split(/\r\n|\r|\n/)
  let start = 0
  let changed = true
  while (changed) {
    changed = false
    while ((lines[start] ?? '').startsWith('\uFEFF')) {
      lines[start] = (lines[start] ?? '').replace(/^\uFEFF+/, '')
      changed = true
    }
    while (start < lines.length && /^[ \t]*$/.test(lines[start] ?? '')) {
      start++
      changed = true
    }
  }
  return lines.slice(start)
}

/** The first reserved marker line (DB-016) in the text as the build
 * writes it — the real scan's own trailing ASCII-whitespace trim first
 * (`char::is_ascii_whitespace`, not JS `\s`), then the built form's
 * 1-based line number. */
export function findReservedLine(text: string): { line: number; marker: string } | null {
  const trailingTrimmed = text.replace(/[\t\n\v\f\r ]+$/, '')
  const lines = splitBuiltForm(trailingTrimmed)
  for (let index = 0; index < lines.length; index++) {
    const line = (lines[index] ?? '').replace(/^[ \t]+|[ \t]+$/g, '')
    if (line === BEGIN_MARKER) return { line: index + 1, marker: BEGIN_MARKER }
    if (line === END_MARKER) return { line: index + 1, marker: END_MARKER }
  }
  return null
}

// ---------------------------------------------------------------------------
// The ALG-023 composition twins (T-357, MAIN-034): the custom editor's
// extend-mode Preview must show the EFFECTIVE cell output — exactly what
// the build writes (the §11.2 chip's own claim), so the dialog composes
// through the build's own rules, not a lookalike. The twins lift from
// the mock layer BYTE-IDENTICALLY (the OUTPUTS_NO_TEXT lift above — a
// source-scan pin in the dialog spec ties each lift to its mock twin,
// so a drift edits the pin, not the semantics; the mock layer must not
// enter the production graph).
// ---------------------------------------------------------------------------

/**
 * ALG-002's twin (`eunomia_core::normalize::variant_text`): CRLF and a
 * lone CR become LF, the leading BOM run and empty lines are dropped
 * (interleaved — a BOM can hide behind an empty line), all trailing
 * ASCII whitespace of the block goes, and everything inside the text
 * survives untouched.
 */
export function normalizeVariantText(content: string): string {
  const converted = content.replace(/\r\n|\r/g, '\n')
  let text = converted.replace(/[ \t\n\f\r]+$/u, '')
  // The leading-edge fixed point: {strip the BOM run, drop the empty
  // lines} until neither consumes anything (an empty line is one whose
  // characters are all ASCII whitespace).
  for (;;) {
    const withoutBom = text.replace(/^\u{FEFF}+/u, '')
    const withoutEmptyLines = withoutBom.replace(/^(?:[ \t\f\r]*\n)*/u, '')
    if (withoutEmptyLines === text) break
    text = withoutEmptyLines
  }
  return text
}

/**
 * ALG-023's twin (`body::compose_extend`): the non-empty halves of the
 * normalized base and supplement joined by exactly one blank line; an
 * empty half contributes nothing, both empty contribute nothing. The
 * arguments are ALREADY-NORMALIZED halves — the caller normalizes
 * (ALG-023 composes `normalize(base)` with `normalize(supplement)`),
 * exactly the mock twin's contract.
 */
export function composeExtend(base: string, supplement: string): string {
  if (base === '' && supplement === '') return ''
  if (supplement === '') return base
  if (base === '') return supplement
  return `${base}\n\n${supplement}`
}
