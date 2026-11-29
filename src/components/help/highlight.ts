/*
 * Help search highlighting (T-367/T-214, HLP-001, D-306 reading 5):
 * the case-insensitive split of a text into plain and <mark>-wrapped
 * segments, plus the rendered-body twins the production window adds —
 * the demo operates on the RENDERED article (its corpus is the
 * rendered textContent, its highlighter walks the rendered DOM's
 * text nodes); the port does both on strings (JS never ported,
 * D-206 — the behavior is). The demo's rules carry over verbatim:
 * the split runs on plain strings and wraps matches in <mark> (no
 * user input can become markup), and the query is never highlighted
 * across element boundaries — each text run is split on its own;
 * such occurrences still match the filter.
 *
 * The rendered-body twins' input is ALWAYS `markdown_preview`'s
 * sanitized product (SEC-005): `htmlPlain` only REMOVES tags and
 * decodes the escaper's entities (it reads the text the reader
 * sees), and `markHtml` only INSERTS <mark> tags around slices of
 * that same string — no decode, no reinterpretation — so the v-html
 * confinement stays MarkdownPreview.vue's alone.
 */

/** One segment of a highlighted text: `mark` is true where the query
 * matched (the segment keeps its original casing). */
export type MarkSegment = { readonly text: string; readonly mark: boolean }

/** Split `text` around every case-insensitive occurrence of `query`.
 * An empty (or whitespace-only, to mirror the demo's trim) query
 * returns the text as one plain segment. */
export const splitMark = (text: string, query: string): readonly MarkSegment[] => {
  const needle = query.trim().toLowerCase()
  if (needle === '') return [{ text, mark: false }]
  const segments: MarkSegment[] = []
  const lower = text.toLowerCase()
  let pos = 0
  for (let idx = lower.indexOf(needle); idx !== -1; idx = lower.indexOf(needle, pos)) {
    if (idx > pos) segments.push({ text: text.slice(pos, idx), mark: false })
    segments.push({ text: text.slice(idx, idx + needle.length), mark: true })
    pos = idx + needle.length
  }
  if (pos < text.length) segments.push({ text: text.slice(pos), mark: false })
  return segments
}

/** Whether `text` contains the query (HLP-001: the match test for the
 * list filter — the same trim + lowercase the split applies). */
export const containsQuery = (text: string, query: string): boolean => {
  const needle = query.trim().toLowerCase()
  return needle === '' || text.toLowerCase().includes(needle)
}

/*
 * The rendered-body twins (D-306 reading 5). The sanitizer escapes
 * text content into visible text; the pipeline's escaper carries the
 * five markup-significant characters (&amp; &lt; &gt; &quot;
 * &#39; — the mock's escapeHtml and the backend's escaper agree on
 * the named forms). htmlPlain decodes exactly those, &amp; last so
 * a decoded value is never re-decoded.
 */

const ENTITIES: readonly [string, string][] = [
  ['&lt;', '<'],
  ['&gt;', '>'],
  ['&quot;', '"'],
  ['&#39;', "'"],
  ['&amp;', '&'],
]

/** The RENDERED body's plain text — the demo's textContent twin (the
 * HLP-001 match corpus: "the title or the rendered body text"). A
 * bounded linear pass: every tag is dropped, every escaped text
 * entity is decoded to its character. */
export const htmlPlain = (html: string): string => {
  let text = html.replace(/<[^>]*>/g, '')
  for (const [entity, char] of ENTITIES) {
    text = text.split(entity).join(char)
  }
  return text
}

/** The escaper's five entity spellings, as one token scan. Entities
 * are ATOMIC in markHtml: a mark inserted inside a spelling would
 * destroy it (&lt; would render as the literal text "&lt;"). */
const ENTITY_TOKEN = /&(?:amp|lt|gt|quot|#39);/g

/** The spellings' decoded characters — the READER's view of a token
 * (the round-2 P3 fidelity fix: the corpus htmlPlain decodes, so the
 * highlight matches the decoded view too; a mark never splits a
 * spelling, it wraps the whole touching token). */
const ENTITY_DECODE: ReadonlyMap<string, string> = new Map([
  ['&lt;', '<'],
  ['&gt;', '>'],
  ['&quot;', '"'],
  ['&#39;', "'"],
  ['&amp;', '&'],
])

/** One text run's tokens: escaped-literal chunks and entity tokens
 * side by side, each carrying its decoded character for the match
 * view. */
type RunToken = { readonly text: string; readonly decoded: string; readonly entity: boolean }

const runTokens = (run: string): readonly RunToken[] => {
  const tokens: RunToken[] = []
  let pos = 0
  for (const match of run.matchAll(ENTITY_TOKEN)) {
    const start = match.index ?? run.length
    if (start > pos) {
      const literal = run.slice(pos, start)
      tokens.push({ text: literal, decoded: literal, entity: false })
    }
    const spelling = match[0]
    tokens.push({ text: spelling, decoded: ENTITY_DECODE.get(spelling) ?? spelling, entity: true })
    pos = start + spelling.length
  }
  if (pos < run.length) {
    const literal = run.slice(pos)
    tokens.push({ text: literal, decoded: literal, entity: false })
  }
  return tokens
}

/**
 * Marks one text run against the DECODED view of its tokens (the
 * demo's decoded text nodes): the match spans are found on the
 * decoded string, an entity token the span touches is wrapped WHOLE
 * (its spelling stays intact), a literal token contributes exactly
 * its in-span slices, and consecutive touching pieces come back as
 * ONE <mark> group (the visible text reads as one highlight). No
 * match in the decoded view → the run comes back byte-identical.
 */
const markLiterals = (run: string, needle: string): string => {
  const tokens = runTokens(run)
  const decoded = tokens.map((token) => token.decoded).join('')
  const lower = decoded.toLowerCase()
  if (needle === '' || !lower.includes(needle)) return run
  const spans: Array<[number, number]> = []
  let idx = lower.indexOf(needle)
  while (idx !== -1) {
    spans.push([idx, idx + needle.length])
    idx = lower.indexOf(needle, idx + needle.length)
  }
  let out = ''
  let group: string | null = null
  let at = 0
  const flush = (): void => {
    if (group !== null) {
      out += `<mark>${group}</mark>`
      group = null
    }
  }
  for (const token of tokens) {
    const start = at
    const end = at + token.decoded.length
    at = end
    const touched = spans.some(([from, to]) => from < end && start < to)
    if (!touched) {
      flush()
      out += token.text
      continue
    }
    if (token.entity) {
      group = (group ?? '') + token.text
      continue
    }
    const text = token.text
    let cursor = start
    for (const [from, to] of spans) {
      const markFrom = Math.max(from, start)
      const markTo = Math.min(to, end)
      if (markFrom >= markTo) continue
      if (markFrom > cursor) {
        flush()
        out += text.slice(cursor - start, markFrom - start)
      }
      group = (group ?? '') + text.slice(markFrom - start, markTo - start)
      cursor = markTo
    }
    if (cursor < end) {
      flush()
      out += text.slice(cursor - start)
    }
  }
  flush()
  return out
}

/**
 * The rendered body's highlight — the demo's TreeWalker twin: the
 * html is tokenized into tags and text runs, every text run is
 * marked against its DECODED view (the demo's text nodes are
 * decoded — round-2 P3), tags pass through untouched (a query can
 * never match inside an attribute value or a tag name — tokens are
 * not text), and entity spellings are atomic: a touching match
 * wraps the whole token, never splits a spelling. The input is
 * markdown_preview's sanitized product; the only tags this function
 * ever adds are its own <mark> pairs. An empty query returns the
 * input unchanged.
 */
export const markHtml = (html: string, query: string): string => {
  const needle = query.trim().toLowerCase()
  if (needle === '') return html
  let out = ''
  let pos = 0
  for (const match of html.matchAll(/<[^>]*>/g)) {
    // matchAll over a global regex always sets the index; the
    // optional typing is the shared RegExpMatchArray shape.
    const tagStart = match.index ?? html.length
    out += markLiterals(html.slice(pos, tagStart), needle)
    out += match[0]
    pos = tagStart + match[0].length
  }
  out += markLiterals(html.slice(pos), needle)
  return out
}
