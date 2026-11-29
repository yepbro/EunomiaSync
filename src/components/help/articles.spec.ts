// The article registry's pins (T-214, HLP-001/005, D-306 reading
// 8): the shipped corpus IS the artifact — the HLP-001 minimum-set
// sentence is the independent oracle for the set and its order (the
// demo HELP array's spelling is the frozen prototype's UI strings,
// the spec's list is its shorthand), every file parses to a title
// and a body, and the corpus carries no unclosed code fence — the
// one real markdown_preview warning kind (D-306 reading 4: a
// shipped warning would be a content bug, guarded HERE rather than
// surfaced to the window's readers).
import { describe, expect, it } from 'vitest'
import { helpArticles, parseHelpArticle } from './articles'

// HLP-001's minimum set, in its own order ("quick start, projects
// and scanning, instructions and variants, schemes A/B/C, sync and
// dirty, backups, history, limits and common errors") — the titles
// spelled as the frozen prototype renders them.
const MINIMUM_SET = [
  'Quick start',
  'Projects and scanning',
  'Instructions and variants',
  'Schemes A/B/C',
  'Sync and unsynced changes',
  'Backups',
  'History and versions',
  'Limits and common errors',
]

describe('the shipped help corpus (HLP-001/005)', () => {
  it('is exactly the spec minimum set as an ordered prefix (HLP-001 names a floor)', () => {
    // The spec says "minimum set" — a legal ninth article must not
    // redden this test; the eight are pinned as the ordered prefix
    // and the corpus may only grow past them. The titles' spelling is
    // the frozen prototype's (the demo HELP array), the spec's list
    // is its shorthand ("sync and dirty", "history").
    expect(helpArticles.length).toBeGreaterThanOrEqual(MINIMUM_SET.length)
    expect(helpArticles.slice(0, MINIMUM_SET.length).map((article) => article.title)).toEqual(
      MINIMUM_SET,
    )
  })

  it('every article parses to a non-empty title and body', () => {
    for (const article of helpArticles) {
      expect(article.title.trim().length).toBeGreaterThan(0)
      expect(article.markdown.trim().length).toBeGreaterThan(0)
    }
  })

  it('no article carries an unclosed code fence (the one warning kind)', () => {
    for (const article of helpArticles) {
      const fences = article.markdown.split('```').length - 1
      expect(fences % 2, `${article.title} has an odd fence count`).toBe(0)
    }
  })

  it('the Markdown body survives the source punctuation (§6.9 shapes)', () => {
    // The marker literals and creation markers are CONTENT here —
    // inline code in the source, never live comments in the file.
    const schemes = helpArticles.find((article) => article.title === 'Schemes A/B/C')
    expect(schemes?.markdown).toContain('<!-- EUNOMIASYNC:BEGIN -->')
    const quickStart = helpArticles.find((article) => article.title === 'Quick start')
    expect(quickStart?.markdown).toContain('<!-- Created by EunomiaSync')
  })
})

describe('parseHelpArticle', () => {
  it('splits the first "# " line as the title and trims the body', () => {
    const parsed = parseHelpArticle('x.md', '# The title\n\nBody text.\n')
    expect(parsed).toEqual({ title: 'The title', markdown: 'Body text.\n' })
  })

  it('trims the body past a CRLF title line too', () => {
    const parsed = parseHelpArticle('crlf.md', '# The title\r\n\r\nBody text.\r\n')
    expect(parsed.title).toBe('The title')
    expect(parsed.markdown).toBe('Body text.\r\n')
  })

  it('throws naming the path when the title line is missing', () => {
    expect(() => parseHelpArticle('broken.md', 'No heading here\n')).toThrow(
      'help article without a "# " title line: broken.md',
    )
  })

  it('throws naming the path when the first line is a deeper heading', () => {
    expect(() => parseHelpArticle('deep.md', '## Not an h1\nBody')).toThrow('deep.md')
  })
})
