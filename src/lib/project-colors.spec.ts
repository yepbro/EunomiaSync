// The palette name vocabulary's behavior (T-146, DB-040). The oracle
// is the spec's own literal list — the same twelve words, in the same
// order, that crates/eunomia-core/src/project.rs's
// `the_palette_is_db_040s_twelve_colors_in_order` pins on the Rust
// side — never anything computed from the module under test.
import { describe, expect, it } from 'vitest'
import { PALETTE } from '../ipc/fixtures/generator'
import {
  PROJECT_COLORS,
  PROJECT_COLOR_BG_CLASSES,
  PROJECT_COLOR_TEXT_CLASSES,
  isProjectColor,
} from './project-colors'

/** DB-040 verbatim (docs/spec.md: "12 colors (`red`, `orange`, …)"). */
const DB_040_TWELVE = [
  'red',
  'orange',
  'amber',
  'lime',
  'green',
  'teal',
  'cyan',
  'blue',
  'indigo',
  'violet',
  'pink',
  'slate',
] as const

describe('PROJECT_COLORS', () => {
  it("is DB-040's twelve members in the spec's order", () => {
    expect([...PROJECT_COLORS]).toEqual([...DB_040_TWELVE])
  })

  it('has exactly twelve members (DB-040: the palette is fixed)', () => {
    expect(PROJECT_COLORS).toHaveLength(12)
  })

  it("is word-for-word the IPC fixtures' PALETTE (a third copy would drift silently)", () => {
    // The fixture generator carries the twelve names for the mock's
    // seed and D-29 pick; it belongs to the mock layer's owner and is
    // only READ here — this pin keeps its copy and the vocabulary from
    // drifting apart (a drift would make the mock emit member strings
    // isProjectColor rejects, with every other test green).
    expect([...PROJECT_COLORS]).toEqual([...PALETTE])
  })
})

describe('isProjectColor', () => {
  it.each([...DB_040_TWELVE])('accepts the member %s', (member) => {
    expect(isProjectColor(member)).toBe(true)
  })

  it.each(['Red', 'RED', 'teal ', '', 'purple', '#ef4444'])(
    'rejects the non-member %j (the Rust rejection literals, plus a hex)',
    (nonMember) => {
      expect(isProjectColor(nonMember)).toBe(false)
    },
  )
})

describe('the class maps', () => {
  it.each([...DB_040_TWELVE])('map %s to its text and fill utilities', (member) => {
    // The class shapes are the API: `proj-<name>` is the token family
    // main.css's @theme inline maps and project-palette.css defines;
    // project-palette.spec.ts pins that CSS side independently.
    expect(PROJECT_COLOR_TEXT_CLASSES[member]).toBe(`text-proj-${member}`)
    expect(PROJECT_COLOR_BG_CLASSES[member]).toBe(`bg-proj-${member}`)
  })

  it('cover exactly the twelve members, nothing else', () => {
    expect(Object.keys(PROJECT_COLOR_TEXT_CLASSES)).toEqual([...DB_040_TWELVE])
    expect(Object.keys(PROJECT_COLOR_BG_CLASSES)).toEqual([...DB_040_TWELVE])
  })
})
