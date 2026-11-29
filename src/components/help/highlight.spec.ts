// The highlight helpers' pins (T-367/T-214, HLP-001, D-306 reading
// 5): the split/filter pair the list uses, and the rendered-body
// twins the production window adds — htmlPlain (the demo's
// textContent corpus) and markHtml (the demo's TreeWalker, on
// strings). The oracles are the demo's own recorded rules: matches
// keep their original casing, an empty query splits nothing, the
// query is never highlighted across element boundaries, and tags
// (attribute values included) are never text.
import { describe, expect, it } from 'vitest'
import { containsQuery, htmlPlain, markHtml, splitMark } from './highlight'

describe('splitMark (the list titles and the body twins share it)', () => {
  it('wraps every case-insensitive match, keeping its original casing', () => {
    expect(splitMark('Quick Start', 'start')).toEqual([
      { text: 'Quick ', mark: false },
      { text: 'Start', mark: true },
    ])
  })

  it('wraps every occurrence', () => {
    expect(splitMark('sync then sync', 'sync')).toEqual([
      { text: 'sync', mark: true },
      { text: ' then ', mark: false },
      { text: 'sync', mark: true },
    ])
  })

  it('returns one plain segment for an empty or whitespace query', () => {
    expect(splitMark('Any text', '')).toEqual([{ text: 'Any text', mark: false }])
    expect(splitMark('Any text', '   ')).toEqual([{ text: 'Any text', mark: false }])
    // The falsifiable shape (T-215 M3): a single space over text that
    // CONTAINS a space — with the trim dropped this would split at the
    // word gap and mark it. A wide-only query cannot match either way.
    expect(splitMark('Any text', ' ')).toEqual([{ text: 'Any text', mark: false }])
  })

  it('splits nothing when the text does not contain the query', () => {
    expect(splitMark('Backups', 'vault')).toEqual([{ text: 'Backups', mark: false }])
  })
})

describe('containsQuery (the HLP-001 match test)', () => {
  it('matches case-insensitively', () => {
    expect(containsQuery('Schemes A/B/C', 'scheme')).toBe(true)
    expect(containsQuery('Backups', 'vault')).toBe(false)
  })

  it('trims the query and treats an empty one as matching everything', () => {
    expect(containsQuery('Backups', '  backups ')).toBe(true)
    expect(containsQuery('', '')).toBe(true)
    expect(containsQuery('anything', '  ')).toBe(true)
  })
})

describe('htmlPlain (the rendered corpus — the demo textContent twin)', () => {
  it('strips tags and keeps the text (the text nodes between tags included)', () => {
    // The demo's corpus is the rendered textContent — the inter-tag
    // newline is a text node and stays.
    expect(htmlPlain('<p>Hello <strong>world</strong></p>\n<p>Second</p>')).toBe(
      'Hello world\nSecond',
    )
  })

  it('decodes the five markup entities the escaper emits, &amp; last', () => {
    expect(htmlPlain('&lt;a&gt; &quot;q&quot; &#39;p&#39; &amp;amp;')).toBe('<a> "q" \'p\' &amp;')
  })

  it('reads the empty body as the empty corpus', () => {
    expect(htmlPlain('')).toBe('')
  })
})

describe('markHtml (the body highlight — the demo TreeWalker twin)', () => {
  it('wraps matching text runs and leaves tags byte-identical', () => {
    expect(markHtml('<p>Run sync now</p>', 'sync')).toBe('<p>Run <mark>sync</mark> now</p>')
  })

  it('returns the input unchanged for an empty or whitespace query', () => {
    expect(markHtml('<p>Anything</p>', '')).toBe('<p>Anything</p>')
    expect(markHtml('<p>Anything</p>', '  ')).toBe('<p>Anything</p>')
    // T-215 round-1 P2-1 (the M3 class on the body twin): text that
    // CONTAINS spaces — with the trim dropped this would mark every
    // gap; a space-free fixture stays green either way and pins
    // nothing.
    expect(markHtml('<p>Run sync now</p>', ' ')).toBe('<p>Run sync now</p>')
  })

  it('wraps every occurrence in every text run', () => {
    expect(markHtml('<p>sync a</p><p>b sync</p>', 'sync')).toBe(
      '<p><mark>sync</mark> a</p><p>b <mark>sync</mark></p>',
    )
  })

  it('never matches inside a tag or its attributes', () => {
    // The img is a tag token (its src passes untouched); the text
    // run after it is the only match.
    expect(markHtml('<img src="sync.png">the sync word', 'sync')).toBe(
      '<img src="sync.png">the <mark>sync</mark> word',
    )
  })

  it('marks the escaped-entity text the way it renders', () => {
    // The run is the ESCAPED form (no decode, no reinterpretation);
    // the match inside it wraps the escaped spelling exactly as the
    // reader's <script> text shows it.
    expect(markHtml('<p>&lt;script&gt; alert</p>', 'script')).toBe(
      '<p>&lt;<mark>script</mark>&gt; alert</p>',
    )
  })

  it('is byte-identical when nothing matches', () => {
    const html = '<p>One &amp; two</p><pre><code>x = 1</code></pre>'
    expect(markHtml(html, 'vault')).toBe(html)
  })

  it('never splits an entity spelling (the entity token is atomic)', () => {
    // Round-1 P2-2: 'lt' is a substring of &lt; — a mark inserted
    // inside the spelling would destroy the entity and mark
    // characters the reader never sees.
    expect(markHtml('<p>&lt;STEM&gt; body</p>', 'lt')).toBe('<p>&lt;STEM&gt; body</p>')
    expect(markHtml('<p>A &amp; b, &#39;c&#39;, &quot;d&quot;</p>', 'amp')).toBe(
      '<p>A &amp; b, &#39;c&#39;, &quot;d&quot;</p>',
    )
    // The literal text around the entities still marks — 'STEM'
    // between the tokens is visible text and matches (the demo's
    // decoded text node would mark it the same way).
    expect(markHtml('<p>&lt;STEM&gt; stem text</p>', 'stem')).toBe(
      '<p>&lt;<mark>STEM</mark>&gt; <mark>stem</mark> text</p>',
    )
    // Double-escaped content is VISIBLE text — its chars mark (the
    // ';' after stays literal).
    expect(markHtml('<p>&amp;lt; visible</p>', 'lt')).toBe('<p>&amp;<mark>lt</mark>; visible</p>')
  })

  it('marks decoded-character matches by wrapping the whole touching entity', () => {
    // Round-2 P3: the corpus htmlPlain DECODES — a query containing
    // an escapable character ('<script') filters on the decoded
    // view, and the body highlight honors it without splitting the
    // spelling: the touching entity token is wrapped whole, the
    // literal part sliced, one group per touching run.
    expect(markHtml('<p>&lt;script&gt; alert</p>', '<script')).toBe(
      '<p><mark>&lt;script</mark>&gt; alert</p>',
    )
    expect(markHtml('<p>&lt;STEM&gt;</p>', '<')).toBe('<p><mark>&lt;</mark>STEM&gt;</p>')
  })
})
