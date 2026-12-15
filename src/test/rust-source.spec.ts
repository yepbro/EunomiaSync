// The shared Rust limit reader's contract (D-650/T-718): every
// fail-loud branch lives here once for the whole spec family
// (settings-facts.spec.ts, commands.spec.ts), plus the single-source
// pin — the card's grep oracle as a committed test: exactly ONE
// definition of the reader in src/, in this helper module.
//
// @ts-expect-error node builtins are not part of the src tsconfig
// project (it declares no node types; adding them is a tsconfig change
// outside this task's file scope). At runtime vitest runs in Node, so
// the import resolves — once node types are added this directive
// becomes unused and typecheck FAILS until it is deleted (the cue to
// remove it).
import { readdirSync, readFileSync } from 'node:fs'
// @ts-expect-error same house pattern, same removal cue.
import { join } from 'node:path'
// @ts-expect-error same house pattern, same removal cue.
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { readRustLimit } from './rust-source'

// The reader's contract on degraded shapes (the eslint-config.spec.ts
// synthetic-input house style): a missing declaration, a duplicated one,
// a commented-out stale copy and a re-spelled type must never answer
// silently — a throw naming the loss, an ambiguity, or the live value
// only.
describe('the Rust limit reader throws on degraded sources', () => {
  it('throws naming the constant when the declaration is gone', () => {
    expect(() => readRustLimit('const OTHER: usize = 5;\n', 'NAME_LIMIT')).toThrowError(
      /carries no `const NAME_LIMIT: usize = <digits>;` declaration/,
    )
  })

  it('throws on a duplicate instead of reading either', () => {
    const source = 'const NAME_LIMIT: usize = 7;\nconst NAME_LIMIT: usize = 100;\n'
    expect(() => readRustLimit(source, 'NAME_LIMIT')).toThrowError(
      /carries 2 `const NAME_LIMIT: usize = <digits>;` declarations — the pin cannot tell which is live/,
    )
  })

  it('reads the live declaration, not a //-commented stale copy', () => {
    // The "kept for reference" shape (the T-526 lesson): the stale copy
    // sits in a line comment above the live line. The line-start anchor
    // cannot match the commented form, so the live value is the answer.
    const source = '// const NAME_LIMIT: usize = 7;\nconst NAME_LIMIT: usize = 100;\n'
    expect(readRustLimit(source, 'NAME_LIMIT')).toBe(100)
  })

  it('treats a non-usize type spelling as no declaration', () => {
    expect(() => readRustLimit('const NAME_LIMIT: u64 = 100;\n', 'NAME_LIMIT')).toThrowError(
      /carries no `const NAME_LIMIT: usize = <digits>;` declaration/,
    )
  })
})

// The single-source pin: the card's grep oracle (the reader's
// definition line in src/ → 1) as a machine check. A reintroduced
// second copy in any spec reddens the count; the location assertion
// keeps the one definition in this helper module.
const moduleUrl = import.meta.url
const srcRoot = fileURLToPath(new URL('../', moduleUrl))

// Definition lines only (line-start anchored, leading indentation
// allowed so an indented second copy reddens too — the round-1 P3);
// `\s+` keeps this literal from matching itself under the plain grep
// oracle.
const READER_DEFINITION = /^[ \t]*(?:export\s+)?const\s+readRustLimit\b/gm

const walkSrcFiles = (dir: URL): URL[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap(
    (entry: { name: string; isDirectory(): boolean; isFile(): boolean }) => {
      if (entry.isDirectory()) return walkSrcFiles(new URL(`${entry.name}/`, dir))
      return entry.isFile() ? [new URL(entry.name, dir)] : []
    },
  )

const readerDefinitions = (): Array<{ path: string; count: number }> =>
  walkSrcFiles(new URL('../', moduleUrl)).flatMap((file) => {
    const matches = [...readFileSync(file, 'utf8').matchAll(READER_DEFINITION)]
    return matches.length === 0 ? [] : [{ path: fileURLToPath(file), count: matches.length }]
  })

describe('the shared Rust limit reader is single-sourced', () => {
  it('has exactly one definition in src/, at src/test/rust-source.ts', () => {
    const found = readerDefinitions()
    const total = found.reduce((sum, entry) => sum + entry.count, 0)
    expect(
      total,
      `src/ must define the shared Rust limit reader exactly once (found ${total}: ${found
        .map((entry) => `${entry.path} (${entry.count})`)
        .join(', ')})`,
    ).toBe(1)
    expect(found.map((entry) => entry.path)).toEqual([join(srcRoot, 'test', 'rust-source.ts')])
  })
})
