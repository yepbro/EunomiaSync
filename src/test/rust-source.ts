// Test support for the specs that pin TS mirrors or refusal wording
// against the backend's private Rust limit constants (D-590/T-681,
// D-650/T-718). TEST-ONLY: specs import this module; nothing under
// src/** outside the *.spec.ts files and the test setups may import
// this module — mechanically enforced by the eslint.config.js
// TEST-ONLY gate: a static import declaration or a dynamic `import()`
// of this module fails `pnpm lint` (D-450, T-751) instead of passing
// silently.
//
// One reader for the whole spec family: the declaration anchor, the
// uniqueness demand and the throw messages live here once, pinned by
// the co-located rust-source.spec.ts (throw branches + the single-
// definition pin).

/**
 * Reads one private Rust limit constant out of the validators' source
 * bytes, or throws naming the loss. The anchor is the D-571
 * declaration shape AT A LINE START (`^const NAME_LIMIT: usize =
 * 100;`): a `//` line comment cannot match it (the line begins with
 * `/` — the T-526 lesson), and the match must be UNIQUE — a
 * block-comment shadow or a second copy reddens as an ambiguity rather
 * than reading either (D-590 reading 1; a block-commented-out live
 * constant cannot compile anyway — the validators reference it — so
 * CI reddens independently). Stated limit: the anchor pins the
 * declaration SHAPE, so a type re-spelling (usize → u64 …) reddens as
 * "no declaration" — the deliberate-update cue.
 */
export const readRustLimit = (source: string, name: string): number => {
  const matches = [...source.matchAll(new RegExp(`^const ${name}: usize = (\\d+);`, 'gm'))]
  if (matches.length === 0) {
    throw new Error(
      `crates/eunomia-core/src/project_validators.rs carries no \`const ${name}: usize = <digits>;\` declaration — the pin has nothing to read`,
    )
  }
  if (matches.length > 1) {
    throw new Error(
      `crates/eunomia-core/src/project_validators.rs carries ${matches.length} \`const ${name}: usize = <digits>;\` declarations — the pin cannot tell which is live`,
    )
  }
  return Number(matches[0][1])
}
