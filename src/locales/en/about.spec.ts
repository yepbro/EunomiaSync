// The REL-004 channel-spelling pin (T-708; re-pointed T-633/D-628).
// REL-004's one update channel is named "stable", and the About
// window's channel line — this directory's about.json, whose
// `about.channelValue` leads with the channel name ("stable — signed
// updates via the Tauri updater from GitHub Releases"; the sentence's
// tail is REL-004's releases fact, not channel text) — must spell
// exactly that word. The line is STATIC catalog text (D-326 reading 2:
// the D-27 posture; the catalog's landed wording is the prototype's
// rendering), never a wire fact — bindings.ts carries no channel
// field.
//
// Until T-633 this pin tied the catalog word to the second stack
// spelling — the Rust `UpdateChannel::Stable.as_str()` arm — as a
// cross-stack equality (the T-681/T-505 packaging-pin class). That
// enum had no production reader (only this pin and updater_tests'
// pins consumed it), and T-633/D-628 deleted it as dead code — so
// the cross-stack tie was given up deliberately and each remaining
// side is pinned against the SPEC LITERAL independently: this file
// pins the catalog word against "stable", and the endpoint half of
// REL-004 is pinned in config_tests.rs against the REL-004 URL
// literal. A drift of the catalog's word from the spec spelling
// reddens here.
//
// The oracle is the spec literal itself — the catalog file is
// asserted as shipped, read from disk with node:fs (the T-483 fs
// idiom) so the assertion sees the shipped bytes, not a
// bundler-transformed import. A reader that finds nothing throws AT
// MODULE LOAD (the readers are evaluated on the real files in
// top-level constants below) — a missing source or anchor is a red
// run, never a silently skipped pin (the strict-anchor posture of
// D-445).
//
// The placement is the collocation rule's own slot: this directory
// owns the catalog file that is the pin's frontend side (D-367's
// model — the spec sits next to the artifact it tests; its src-root
// slot is for artifacts no src/ subdirectory owns).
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
// a locale catalog is no asset (the version-pin.spec.ts readSource
// pattern passes a variable for the same reason).
const readSource = (relative: string): string =>
  readFileSync(new URL(relative, import.meta.url), 'utf8')

const ABOUT_CATALOG = './about.json'

// REL-004: "There is one update channel (stable)" — the spec literal
// this pin holds the catalog's word against (UPD-005's About line
// shows the same spelling).
const REL_004_CHANNEL = 'stable'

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
 * whole value becomes the word and the pin reddens, the strict-anchor
 * posture). An empty leading segment is a shape break — thrown, never
 * read as an empty channel name (the non-empty guard closes the
 * `'' === ''` hole).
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

const aboutChannelWord = channelWordOf(readAboutChannelValue(readSource(ABOUT_CATALOG)))

describe('the REL-004 channel pin: the About catalog\'s channel word ↔ the spec\'s "stable" (T-708, re-pointed T-633)', () => {
  it("the About line spells REL-004's channel word", () => {
    expect(
      aboutChannelWord,
      `channel drift: ${ABOUT_CATALOG}'s About line says "${aboutChannelWord}", ` +
        `REL-004 names the one channel "${REL_004_CHANNEL}" — align the spelling deliberately`,
    ).toBe(REL_004_CHANNEL)
  })
})

// The readers' contract, exercised directly on degraded shapes (the
// settings-facts.spec.ts synthetic-input house style): a missing key,
// a shape break must never answer silently — a throw naming the loss,
// or the live value only.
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
    // posture): the whole value becomes the word, and the pin reddens
    // on it — never a silent re-spelling.
    expect(channelWordOf('stable \u2013 signed updates')).toBe('stable \u2013 signed updates')
  })

  it('a value with no leading channel word is thrown, never read empty', () => {
    expect(() => channelWordOf(' \u2014 signed updates')).toThrowError(/no leading channel word/)
  })
})
