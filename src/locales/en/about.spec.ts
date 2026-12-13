// The REL-004 channel-spelling pin (T-708, the D-595 recorded
// follow-up). REL-004's one update channel is spelled TWICE across the
// stack, and until this pin nothing held the two spellings together:
//
//   1. the About window's channel line — this directory's about.json,
//      whose `about.channelValue` leads with the channel name ("stable
//      — signed updates via the Tauri updater from GitHub Releases";
//      the sentence's tail is REL-004's releases fact, not channel
//      text). The line is STATIC catalog text (D-326 reading 2: the
//      D-27 posture; the catalog's landed wording is the prototype's
//      rendering), never a wire fact — bindings.ts carries no channel
//      field;
//   2. the Rust truth — the `Self::Stable => "…"` arm of
//      `UpdateChannel::as_str()` in src-tauri/src/updater.rs (the
//      module-owned typed form of REL-004's one-channel fact).
//
// Each stack already guards its own copy (AboutDialog.spec.ts pins the
// rendered string; updater_tests.rs's the_only_channel_is_stable pins
// as_str(); config_tests.rs pins STABLE_ENDPOINT against the conf —
// the owner's ruling retired nothing). This pin ADDS the cross-stack
// tie, the T-681/T-505 packaging-pin class: a drift of either spelling
// alone reddens here, naming both forms.
//
// The oracle is the equality requirement itself — neither side
// "mirrors" the other: both files are asserted as shipped, read from
// disk with node:fs (the T-483 fs idiom) so the assertion sees the
// shipped bytes, not a bundler-transformed import. A reader that finds
// nothing throws AT MODULE LOAD (the readers are evaluated on the real
// files in top-level constants below) — a missing source or anchor is
// a red run, never a silently skipped pin (the strict-anchor posture
// of D-445).
//
// The placement is the collocation rule's own slot: this directory
// owns the catalog file that is the pin's frontend side (D-367's model
// — the spec sits next to the artifact it tests; its src-root slot is
// for artifacts no src/ subdirectory owns).
//
// @ts-expect-error node builtins are not part of the src tsconfig
// project (it declares no node types; adding them is a tsconfig change
// outside this task's file scope). At runtime vitest runs in Node, so
// the import resolves — once node types are added this directive
// becomes unused and typecheck FAILS until it is deleted (the cue to
// remove it).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// The variable indirection is load-bearing: vite statically rewrites
// `new URL('<literal>', import.meta.url)` into an asset reference, and
// a locale catalog and a Rust source are no assets (the
// version-pin.spec.ts readSource pattern passes a variable for the
// same reason).
const readSource = (relative: string): string =>
  readFileSync(new URL(relative, import.meta.url), 'utf8')

const ABOUT_CATALOG = './about.json'
const RUST_UPDATER = '../../../src-tauri/src/updater.rs'

// The About line's channel word is the sentence's leading segment,
// closed by the separator — a plain space, U+2014 em dash, plain
// space.
const CHANNEL_SEPARATOR = ' \u2014 '

/**
 * Reads the catalog's `about.channelValue` as a non-empty string, or
 * throws naming the loss (the version-pin.spec.ts readVersion
 * contract): a missing or non-string key must never pin green on
 * `undefined === undefined`.
 */
const readAboutChannelValue = (raw: string): string => {
  const parsed: unknown = JSON.parse(raw)
  if (typeof parsed !== 'object' || parsed === null || !('about' in parsed)) {
    throw new Error(
      `${ABOUT_CATALOG} carries no top-level "about" object — the channel pin has no oracle`,
    )
  }
  const section = (parsed as { about: unknown }).about
  if (typeof section !== 'object' || section === null || !('channelValue' in section)) {
    throw new Error(
      `${ABOUT_CATALOG} carries no "about.channelValue" — the pin has nothing to compare`,
    )
  }
  const value = (section as { channelValue: unknown }).channelValue
  if (typeof value !== 'string' || value === '') {
    throw new Error(
      `${ABOUT_CATALOG}'s "about.channelValue" is not a non-empty string — the pin has nothing to compare`,
    )
  }
  return value
}

/**
 * Extracts the channel word from the catalog sentence: the leading
 * segment up to the separator, or the whole value when the sentence
 * carries no separator (an alternate separator is no boundary — the
 * whole value becomes the word and the pairwise pin reddens, the
 * strict-anchor posture). An empty leading segment is a shape break —
 * thrown, never read as an empty channel name (the non-empty guard
 * closes the `'' === ''` hole).
 */
const channelWordOf = (value: string): string => {
  const separatorAt = value.indexOf(CHANNEL_SEPARATOR)
  const word = separatorAt === -1 ? value : value.slice(0, separatorAt)
  if (word === '') {
    throw new Error(
      `${ABOUT_CATALOG}'s channelValue carries no leading channel word — empty value or separator-first shape`,
    )
  }
  return word
}

/**
 * Reads the `as_str()` literal out of the updater's source bytes, or
 * throws naming the loss. The anchor is the SHAPE, never a line
 * number: the `impl UpdateChannel` block, its `fn as_str`, and the
 * match arm `Self::Stable => "…"` at a horizontally indented line
 * start (`[ \t]` — `\s` would span newlines and admit a column-0 arm;
 * the T-526 lesson: a `///` line comment cannot match, its line begins
 * with `/`). The scan window is TEMPERED — it cannot pass the method
 * body's own four-space closing brace — so the arm must sit INSIDE
 * `as_str`: a removed arm is a miss (thrown), and a later method's arm
 * of the same impl is unreachable, never silently answered. The match
 * must be UNIQUE: a second real block reddens as an ambiguity instead
 * of reading either.
 */
const rustChannelLiteralOf = (source: string): string => {
  const matches = [
    ...source.matchAll(
      /impl UpdateChannel \{[\s\S]*?fn as_str\b(?:(?!^ {4}\})[\s\S])*?^[ \t]+Self::Stable\s*=>\s*"([^"]+)",?[ \t]*$/gm,
    ),
  ]
  if (matches.length === 0) {
    throw new Error(
      `${RUST_UPDATER} carries no \`Self::Stable => "…"\` arm inside \`as_str\`'s body — the channel pin has no oracle`,
    )
  }
  if (matches.length > 1) {
    throw new Error(
      `${RUST_UPDATER} carries ${matches.length} \`Self::Stable\` arms behind \`as_str\` — the pin cannot tell which is live`,
    )
  }
  return matches[0][1]
}

const aboutChannelWord = channelWordOf(readAboutChannelValue(readSource(ABOUT_CATALOG)))
const rustChannel = rustChannelLiteralOf(readSource(RUST_UPDATER))

describe("the REL-004 channel pin: the About catalog's channel word ↔ UpdateChannel::Stable.as_str() (T-708)", () => {
  it('the About line spells the same channel word as_str() returns', () => {
    expect(
      aboutChannelWord,
      `channel drift: ${ABOUT_CATALOG}'s About line says "${aboutChannelWord}", ` +
        `${RUST_UPDATER}'s as_str() returns "${rustChannel}" — align the two spellings deliberately`,
    ).toBe(rustChannel)
  })
})

// The readers' contract, exercised directly on degraded shapes (the
// settings-facts.spec.ts synthetic-input house style): a missing key,
// a shape break, a missing or duplicated Rust arm must never answer
// silently — a throw naming the loss, an ambiguity, or the live value
// only.
describe('the readers fail loudly on degraded sources', () => {
  it('the catalog reader throws naming the section when "about" is gone', () => {
    expect(() => readAboutChannelValue('{}')).toThrowError(
      /carries no top-level "about" object — the channel pin has no oracle/,
    )
  })

  it('the catalog reader throws naming the key when channelValue is gone', () => {
    expect(() => readAboutChannelValue('{"about": {}}')).toThrowError(
      /carries no "about.channelValue" — the pin has nothing to compare/,
    )
  })

  it('a non-string or empty channelValue is a named loss, never a green comparison', () => {
    expect(() => readAboutChannelValue('{"about": {"channelValue": null}}')).toThrowError(
      /is not a non-empty string/,
    )
    // The '' half of the same guard — the branch the non-empty comment
    // names (the `'' === ''` hole); it must throw, not compare.
    expect(() => readAboutChannelValue('{"about": {"channelValue": ""}}')).toThrowError(
      /is not a non-empty string/,
    )
  })

  it('the channel word is the leading segment before the separator', () => {
    expect(channelWordOf('stable \u2014 signed updates via the Tauri updater')).toBe('stable')
    expect(channelWordOf('stable')).toBe('stable')
    // An alternate separator is no boundary (the strict-anchor
    // posture): the whole value becomes the word, and the pairwise pin
    // reddens on it — never a silent re-spelling.
    expect(channelWordOf('stable \u2013 signed updates')).toBe('stable \u2013 signed updates')
  })

  it('a value with no leading channel word is thrown, never read empty', () => {
    expect(() => channelWordOf(' \u2014 signed updates')).toThrowError(/no leading channel word/)
  })

  it('the Rust reader reads the live arm, not a commented-out stale copy', () => {
    // The stale copy sits INSIDE the match body, where a commented-out
    // arm realistically lives (the T-526 lesson): the arm's horizontal
    // line-start anchor cannot match the commented form, so the live
    // value is the answer — with a weaker anchor this synthetic input
    // would answer the stale "beta" and the test would fail.
    const source = [
      'impl UpdateChannel {',
      "    const fn as_str(self) -> &'static str {",
      '        match self {',
      '            /// Self::Stable => "beta",',
      '            Self::Stable => "stable",',
      '        }',
      '    }',
      '}',
    ].join('\n')
    expect(rustChannelLiteralOf(source)).toBe('stable')
  })

  it('the Rust reader throws when the arm is gone from as_str itself', () => {
    const source = [
      'impl UpdateChannel {',
      "    const fn as_str(self) -> &'static str {",
      '        todo!()',
      '    }',
      '}',
    ].join('\n')
    expect(() => rustChannelLiteralOf(source)).toThrowError(
      /carries no `Self::Stable => "…"` arm inside `as_str`'s body/,
    )
  })

  it('the Rust reader never answers a later method of the same impl', () => {
    // The tempered window stops at as_str's own closing brace: an arm
    // in a FOLLOW-UP method of the same impl is unreachable — the
    // reader throws on the missing arm instead of answering the
    // foreign literal.
    const source = [
      'impl UpdateChannel {',
      "    const fn as_str(self) -> &'static str {",
      '        todo!()',
      '    }',
      '',
      "    fn other(self) -> &'static str {",
      '        match self {',
      '            Self::Stable => "beta",',
      '        }',
      '    }',
      '}',
    ].join('\n')
    expect(() => rustChannelLiteralOf(source)).toThrowError(
      /carries no `Self::Stable => "…"` arm inside `as_str`'s body/,
    )
  })

  it('the Rust reader throws on a second impl instead of reading either', () => {
    const live = [
      'impl UpdateChannel {',
      "    fn as_str(self) -> &'static str {",
      '        match self {',
      '            Self::Stable => "stable",',
      '        }',
      '    }',
      '}',
    ].join('\n')
    expect(() => rustChannelLiteralOf(`${live}\n${live}`)).toThrowError(
      /carries 2 `Self::Stable` arms behind `as_str` — the pin cannot tell which is live/,
    )
  })
})
