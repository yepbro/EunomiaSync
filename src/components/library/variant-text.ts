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
