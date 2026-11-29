/**
 * The editor's "Add variant" name rule (T-193, LIB-017): a new variant
 * starts "with the first free name 'Variant N'". The template comes
 * from the caller (the dialog binds the `library.editor.
 * variantNameTemplate` key — en: "Variant {n}", the spec's literal);
 * the command takes the caller's name and validates it §6.9-style
 * (trim, 1–100, NOCASE-unique among the instruction's ACTIVE
 * variants), so the UI computes the free name against the STORED names
 * — the smallest positive N whose rendered "Variant N" is absent
 * case-insensitively. The prototype's `freeVariantName` rule
 * (docs/prototype/app.js ~1905), which the demo's list follows, is the
 * visual reference.
 */

/**
 * The first free "Variant N" name against the stored names (NOCASE —
 * the command's uniqueness rule). `takenNames` carries the instruction
 * variants' stored names verbatim; the comparison lowercases both
 * sides, matching the backend's NOCASE check. The walk is bounded: a
 * template that stops interpolating `{n}` would spin forever — a
 * contract bug in the locale key, thrown loudly.
 */
const NAME_WALK_BOUND = 10_000

export function firstFreeVariantName(
  takenNames: readonly string[],
  template: (n: number) => string,
): string {
  const taken = new Set(takenNames.map((name) => name.trim().toLowerCase()))
  for (let n = 1; n <= NAME_WALK_BOUND; n += 1) {
    const candidate = template(n)
    if (!taken.has(candidate.trim().toLowerCase())) return candidate
  }
  throw new Error(
    `firstFreeVariantName: no free name within ${NAME_WALK_BOUND} candidates — the template must interpolate {n}`,
  )
}
