/*
 * The project color palette's name vocabulary (T-146, DB-040/DB-041).
 * A project's stored `color` is one of these member strings — the wire
 * type is the core `Color` enum exported through src/bindings.ts
 * (T-684/D-655), so this module derives its `ProjectColor` alias from
 * that single definition (crates/eunomia-core/src/project.rs: the
 * `Color::ALL` order is the DB-040 order pinned below) and carries the
 * same order for the runtime palette of the IPC fixtures.
 *
 * The palette's hex values do NOT live here: they are theme-aware CSS
 * custom properties in src/styles/project-palette.css, mapped to
 * Tailwind utilities by main.css's @theme inline block. This module
 * carries only the names and the class strings — the class literals
 * (`text-proj-red` … `bg-proj-slate`) are spelled out in full on
 * purpose: Tailwind's scanner generates only the utilities whose full
 * class names appear in the scanned sources, so a computed
 * `text-proj-${name}` would ship no CSS at all. The two ends are pinned
 * together by src/styles/project-palette.spec.ts.
 */
import type { Color } from '../ipc/contract'

/** DB-040's twelve palette members, in the spec's order (the Rust
 * `Color::ALL` order). The stored `color` is one of these strings. */
export const PROJECT_COLORS = [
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
] as const satisfies readonly Color[]

/** A stored project color: one of DB-040's twelve members. */
export type ProjectColor = Color

/**
 * The text-utility class per member (the palette color AS the label's
 * text color — the usage DB-040's contrast clause talks about). Every
 * value clears WCAG AA 4.5:1 on the app's text backgrounds in both
 * themes; the proof is src/styles/project-palette.spec.ts.
 */
export const PROJECT_COLOR_TEXT_CLASSES = {
  red: 'text-proj-red',
  orange: 'text-proj-orange',
  amber: 'text-proj-amber',
  lime: 'text-proj-lime',
  green: 'text-proj-green',
  teal: 'text-proj-teal',
  cyan: 'text-proj-cyan',
  blue: 'text-proj-blue',
  indigo: 'text-proj-indigo',
  violet: 'text-proj-violet',
  pink: 'text-proj-pink',
  slate: 'text-proj-slate',
} as const satisfies Record<ProjectColor, string>

/**
 * The fill-utility class per member (the color dot, the settings
 * swatch — the decorative usages). Same values as the text classes
 * resolve to; a separate map so a consumer never assembles class
 * strings by hand.
 */
export const PROJECT_COLOR_BG_CLASSES = {
  red: 'bg-proj-red',
  orange: 'bg-proj-orange',
  amber: 'bg-proj-amber',
  lime: 'bg-proj-lime',
  green: 'bg-proj-green',
  teal: 'bg-proj-teal',
  cyan: 'bg-proj-cyan',
  blue: 'bg-proj-blue',
  indigo: 'bg-proj-indigo',
  violet: 'bg-proj-violet',
  pink: 'bg-proj-pink',
  slate: 'bg-proj-slate',
} as const satisfies Record<ProjectColor, string>

/**
 * Whether `value` is one of DB-040's twelve members. The wire's
 * `color: string` crosses this guard before it reaches a palette
 * class; the CSS carries its own fallback for a miss
 * (`background: var(--c, var(--ink-muted))`, the dot's rule).
 */
export function isProjectColor(value: string): value is ProjectColor {
  return (PROJECT_COLORS as readonly string[]).includes(value)
}
