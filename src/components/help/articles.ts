/*
 * The Help window's article registry (T-214, HLP-001/005, D-306
 * reading 2): the production article source the card names — Markdown
 * files as app resources, bundled into the frontend build through
 * Vite's `?raw` glob (the mechanism verified under the installed
 * vite/vitest before adoption). HLP-005: the FAQ "is stored in the
 * app resources as Markdown in English and is updated together with
 * the app" — a file added here joins the window with no other edit;
 * the numbered slugs make the glob's lexicographic key order the
 * list's order (HLP-001's enumeration order, the demo HELP array's).
 *
 * The parse: the file's first `# ` line is the article's title (the
 * pane's h3; the body's own headings start at #### in the source so
 * they stay nested under it — the demo's recorded convention), the
 * rest is the body rendered through `markdown_preview` (§7.10,
 * SEC-005/D-15). A file without the title line throws at import
 * naming the path: this is the app's own shipped content, a loud
 * import-time failure beats a silently missing title (the content
 * cards T-216…218 edit these files).
 *
 * Titles and bodies are CONTENT, not UI copy: they render as-is and
 * are the search's corpus (the i18n catalog carries only the
 * window's own chrome).
 */

/** One help article: the display title and its Markdown body source. */
export type HelpArticleSource = {
  /** The first `# ` line's text (the pane's h3; the list's label). */
  readonly title: string
  /** The body's Markdown source, rendered through markdown_preview. */
  readonly markdown: string
}

/**
 * Splits one raw .md resource into its article shape: the first `#
 * ` line (must be the file's first line — the file's own h1) is the
 * title, everything after it (leading blank lines trimmed) is the
 * body. Exported for the malformed-file test; the glob below is the
 * only production caller.
 */
export function parseHelpArticle(path: string, source: string): HelpArticleSource {
  const newline = source.indexOf('\n')
  const firstLine = newline === -1 ? source : source.slice(0, newline)
  const title = firstLine.startsWith('# ') ? firstLine.slice(2).trim() : ''
  if (title === '') {
    throw new Error(`help article without a "# " title line: ${path}`)
  }
  return {
    title,
    markdown: newline === -1 ? '' : source.slice(newline + 1).replace(/^[\r\n]+/, ''),
  }
}

// The glob keys sort lexicographically; the numbered slugs carry the
// HLP-001 order (recorded in D-306 reading 2). The record is frozen
// at module init — the corpus is session-immutable app content.
const RAW_FILES: Record<string, string> = import.meta.glob('./articles/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
})

/** The articles, in the slugs' (HLP-001's) order. */
export const helpArticles: readonly HelpArticleSource[] = Object.keys(RAW_FILES)
  .sort()
  .flatMap((path) => {
    const source = RAW_FILES[path]
    return source === undefined ? [] : [parseHelpArticle(path, source)]
  })
