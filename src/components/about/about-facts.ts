// The About window's static facts (T-212): the two facts the window
// renders that `app_info` does NOT serve. The brand line's product
// name — AppInfo (src/bindings.ts:2045) carries no product-name field,
// and widening it is a backend change; the dependency licenses —
// REL-004's list is generated at build time by the infra card T-235,
// and until that resource lands the list is the demo's compact sample
// (docs/prototype/index.html 3909–3914, the block 3906–3916) with the
// catalog's demo-data hint (`about.licensesHint`).
//
// The T-235 seam: the generated resource replaces DEPENDENCY_LICENSES
// and deletes the stub — the module keeps PRODUCT_NAME. Both are
// display constants rendered verbatim (no catalog interpolation).
// Everything else the window shows is wire-served (`app_info`) or
// catalog text (src/locales/en/about.json).

/** The brand line's product name (the prototype's static markup,
 * docs/prototype/index.html 3850). */
export const PRODUCT_NAME = 'EunomiaSync'

/** The dependency-licenses stub (REL-004; the demo's compact sample,
 * docs/prototype/index.html 3909–3914) — the T-235 seam recorded in
 * DECISIONS.md D-326 reading 3. */
export const DEPENDENCY_LICENSES: readonly string[] = [
  'rusqlite 0.32 — MIT/Apache-2.0',
  'tauri 2.x — MIT/Apache-2.0',
  'vue 3.x — MIT',
  'sha2 0.10 — MIT/Apache-2.0',
  'jiff 0.1 — MIT/Apache-2.0',
  'pulldown-cmark 0.12 — MIT',
]
