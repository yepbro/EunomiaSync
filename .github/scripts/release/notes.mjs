#!/usr/bin/env node
// Release notes extraction from CHANGELOG.md (T-234, REL-002, D-513).
// The grammar is CONTRIBUTING.md's "Maintaining CHANGELOG.md" section —
// Keep a Changelog 1.1.0 with this repo's rules — and this module is its
// mechanical consumer. The output feeds latest.json's `notes` field
// (tauri-plugin-updater reads it; the About update card renders it as
// escaped plain text) and the GitHub Release draft body.
//
// The transformation is the one CONTRIBUTING.md "How release notes are
// consumed" fixes: the bullets under the released version's section, with
// the leading `- ` removed, joined by single newlines.
//
// Grammar enforced here (anything else is refused loudly — silently
// dropping a wrapped bullet would publish incomplete notes):
// - a released section heading is `## [X.Y.Z] - YYYY-MM-DD` — X.Y.Z strict
//   SemVer core (no pre-release suffixes: D-513), the date zero-padded ISO;
//   `## [Unreleased]` is the other allowed `## ` heading, and any other
//   `## ` line is a malformed heading, not prose to skip;
// - inside a section, `### ` headings must be exactly one of the six change
//   types (Added, Changed, Deprecated, Removed, Fixed, Security);
// - an entry is one `- ` bullet on a single line;
// - blank lines, HTML comments (`<!-- ... -->`) and reference link
//   definitions (`[label]: url` — the file's bottom links) are not content;
// - a section for the requested version with zero bullets is an error: the
//   version was bumped but nothing was recorded.
//
// Exit codes: 0 — the section was found and is grammatical (JSON on
// stdout); 1 — the changelog has no section for the version, or the section
// has no entries; 2 — usage error, unreadable file, or out-of-grammar
// content this parser refuses to guess around.
//
// Usage, from the repo root:
//   node .github/scripts/release/notes.mjs CHANGELOG.md 0.1.0
//   node .github/scripts/release/notes.mjs CHANGELOG.md 0.1.0 --out notes.txt
// Tests: node --test .github/scripts/release/notes.test.mjs
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

/** The parser refuses to guess around this input: exit 2. */
export class InputError extends Error {}
/** The changelog fails the release-notes check: exit 1. */
export class ChangelogError extends Error {}

/** The six change types, exactly as CONTRIBUTING.md fixes them. */
export const CHANGE_TYPES = ['Added', 'Changed', 'Deprecated', 'Removed', 'Fixed', 'Security']

/** `## [X.Y.Z] - YYYY-MM-DD` — the released section heading. */
export const RELEASED_HEADING =
  /^## \[(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)\] - (\d{4}-\d{2}-\d{2})$/

/** The changelog's bottom reference link definitions are not content. */
const LINK_DEFINITION = /^\[[^\]]+\]:\s*\S/

/**
 * `YYYY-MM-DD` as RFC 3339 midnight UTC — the `pub_date` shape
 * tauri-plugin-updater 2.14.1 parses (OffsetDateTime::parse, Rfc3339).
 * An impossible calendar date (2026-02-30) is refused, not passed on: the
 * updater would fail on it at check time, far from the cause.
 */
export function toRfc3339(isoDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    throw new InputError(`${JSON.stringify(isoDate)} is not an ISO date (YYYY-MM-DD)`)
  }
  const utc = new Date(`${isoDate}T00:00:00Z`)
  if (Number.isNaN(utc.getTime()) || utc.toISOString().slice(0, 10) !== isoDate) {
    throw new InputError(`${JSON.stringify(isoDate)} is not a real calendar date`)
  }
  return `${isoDate}T00:00:00Z`
}

/**
 * The released section for `version`: heading, change-type headings and
 * bullets, in document order. Returns
 * { version, date, bullets } — `bullets` are the entry texts with the
 * leading `- ` already removed.
 *
 * ChangelogError: no section for the version, or the section has no
 * entries. InputError: malformed headings or non-grammatical lines inside
 * the requested section.
 */
export function extractReleaseSection(changelogText, version) {
  if (typeof changelogText !== 'string' || typeof version !== 'string') {
    throw new InputError('extractReleaseSection takes the changelog text and a version string')
  }
  const lines = changelogText.split(/\r?\n/)
  let inTarget = false
  let date
  let currentType
  let inComment = false
  const bullets = []
  for (const [index, raw] of lines.entries()) {
    const line = raw.trimEnd()
    const where = `line ${index + 1}`

    if (line.startsWith('## ')) {
      if (inTarget) break // the next section ends the requested one; a
      // comment still open here is caught after the loop (one check
      // covers both the boundary and end-of-input cases — the round-2
      // mutation battery showed a second throw here was redundant)
      if (line === '## [Unreleased]') continue
      const heading = RELEASED_HEADING.exec(line)
      if (!heading) {
        throw new InputError(
          `${where}: ${JSON.stringify(line)} is neither "## [Unreleased]" nor a ` +
            '"## [X.Y.Z] - YYYY-MM-DD]" released heading (CONTRIBUTING.md, D-513)',
        )
      }
      const headingVersion = `${heading[1]}.${heading[2]}.${heading[3]}`
      if (headingVersion === version) {
        inTarget = true
        date = heading[4]
      }
      continue
    }

    if (!inTarget) continue
    // HTML comments are not content, including the multi-line ones the
    // shipped CHANGELOG.md header uses (the round-1 review P2-2: the
    // comment under [Unreleased] rides into the released section when a
    // release replaces that heading, and a continuation line that does
    // not start with '<!--' used to hit the refusal below).
    if (inComment) {
      if (line.includes('-->')) inComment = false
      continue
    }
    if (line.startsWith('<!--')) {
      if (!line.includes('-->')) inComment = true
      continue
    }
    if (line === '' || LINK_DEFINITION.test(line)) continue

    if (line.startsWith('### ')) {
      const type = line.slice(4)
      if (!CHANGE_TYPES.includes(type)) {
        throw new InputError(
          `${where}: ${JSON.stringify(line)} is not one of the six change types ` +
            `(${CHANGE_TYPES.join(', ')})`,
        )
      }
      currentType = type
      continue
    }

    const bullet = /^- (.+)$/.exec(line)
    if (bullet) {
      bullets.push({ type: currentType, text: bullet[1] })
      continue
    }
    if (line.startsWith('#')) {
      throw new InputError(
        `${where}: ${JSON.stringify(line)} — headings deeper than ### are not in the grammar`,
      )
    }
    throw new InputError(
      `${where}: ${JSON.stringify(line)} is not a "- " bullet, a change-type heading, a ` +
        'comment, a link definition or a blank line — a wrapped or unmarked entry line',
    )
  }

  if (inTarget && inComment) {
    // A comment still open at the section boundary or at end of input is
    // malformed: silently skipping on would swallow every line after the
    // unclosed `<!--` as "comment", dropping real entries.
    throw new InputError('the HTML comment opened inside the section is never closed')
  }
  if (!inTarget) {
    throw new ChangelogError(
      `CHANGELOG.md has no released section for ${JSON.stringify(version)} — the release ` +
        'heading is "## [X.Y.Z] - YYYY-MM-DD" (CONTRIBUTING.md)',
    )
  }
  if (bullets.length === 0) {
    throw new ChangelogError(
      `the [${version}] section of CHANGELOG.md records no entries — the version was ` +
        'released with an empty changelog',
    )
  }
  // A bullet before any ### heading is grammatically possible to write but
  // outside the documented rules (entries live under a change type).
  if (bullets.some((bullet) => bullet.type === undefined)) {
    throw new InputError(
      'entries before any change-type heading — bullets belong under one of ' +
        `the six ### types (${CHANGE_TYPES.join(', ')})`,
    )
  }
  toRfc3339(date) // refuse impossible dates here, at the cause
  return { version, date, bullets }
}

/**
 * The CONTRIBUTING.md notes contract: the bullet texts, leading `- `
 * removed, joined by single newlines.
 */
export function notesText(bullets) {
  return bullets.map((bullet) => bullet.text).join('\n')
}

/** The release-notes payload the workflow consumes. */
export function releaseNotes(changelogText, version) {
  const section = extractReleaseSection(changelogText, version)
  return {
    version,
    date: section.date,
    pubDate: toRfc3339(section.date),
    notes: notesText(section.bullets),
  }
}

function main(argv) {
  const [changelogPath, version, ...rest] = argv
  let outPath
  if (rest[0] === '--out') {
    outPath = rest[1]
    if (outPath === undefined) {
      console.error('release: --out needs a file path')
      return 2
    }
    rest.splice(0, 2)
  }
  if (changelogPath === undefined || version === undefined || rest.length > 0) {
    console.error('usage: notes.mjs <CHANGELOG.md> <X.Y.Z> [--out <notes.txt>]')
    return 2
  }

  let text
  try {
    text = readFileSync(changelogPath, 'utf8')
  } catch (error) {
    console.error(`release: cannot read ${changelogPath}: ${error.message}`)
    return 2
  }
  let payload
  try {
    payload = releaseNotes(text, version)
  } catch (error) {
    if (!(error instanceof InputError || error instanceof ChangelogError)) throw error
    console.error(`release: ${error.message}`)
    return error instanceof ChangelogError ? 1 : 2
  }
  if (outPath !== undefined) {
    try {
      writeFileSync(outPath, `${payload.notes}\n`)
    } catch (error) {
      console.error(`release: cannot write ${outPath}: ${error.message}`)
      return 2
    }
  }
  console.log(JSON.stringify(payload))
  return 0
}

const isEntryPoint = (() => {
  try {
    return pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url
  } catch {
    return false
  }
})()

if (isEntryPoint) {
  process.exitCode = main(process.argv.slice(2))
}
