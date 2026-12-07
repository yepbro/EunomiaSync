// The spec §12.2 row table for the pre-release performance workflow
// (T-237, D-527): the eight metric rows, each row's target, and the
// evidence this workflow can and cannot produce for it. This file is
// the single source shared by the criterion extraction (benches.mjs),
// the report assembly (report.mjs) and their tests — which pin the
// table against the spec's own table (docs/spec.md §12.2, the eight
// rows at the time of writing), so a typo'd budget or bench id cannot
// silently move a verdict.
//
// The kinds:
// - 'bench'  — measured by `cargo bench -p eunomia-load` (D-135). The
//   bench id is the criterion group/function pair: criterion 0.8.2
//   writes its estimates to
//   target/criterion/<group>/<function>/new/estimates.json (verified
//   in the installed sources: src/analysis/mod.rs writes
//   <id>/new/estimates.json, the id's directory name is
//   make_filename_safe(group)/make_filename_safe(function) per
//   src/report.rs, and WallTime values are nanoseconds per
//   Measurement::to_f64 = Duration::as_nanos).
// - 'e2e'    — measured by e2e/matrix-scroll-perf.spec.ts (T-223): the
//   spec hard-asserts the row's two halves (>= 50 fps, <= 3000 matrix
//   DOM nodes); the workflow records the run's exit status and the
//   report line the spec prints (e2e-fps.mjs).
// - 'manual' — NOT measurable in a CI runner the spec's way: the
//   whole-app release-profile verdict is the reference machine's
//   (docs/manual-smoke.md item 7). The report states such a row as
//   unconfirmed-pending-manual-verdict with the pointer — never a
//   fabricated number (rule 11; the release checklist's own wording:
//   an unmeasured row is unconfirmed, not a pass).

/** The reference machine §12.2 pins its budgets to (spec §12.2). */
export const SPEC_REFERENCE_MACHINE = '4 cores, 16 GB RAM, SSD'

/**
 * The eight §12.2 rows, in the spec table's order. `budgetNs` exists
 * only for bench rows (the target's numeric ceiling in nanoseconds);
 * the e2e row's two halves live inside its spec; manual rows have no
 * automation to compare against at all.
 */
export const ROWS = [
  {
    id: 'startup',
    metric: 'Startup until the window is ready (set L)',
    target: 'no more than 2 s',
    kind: 'manual',
    manualPointer:
      "docs/manual-smoke.md item 7 — the reference-machine manual verdict: launch over the seeded set-L world, time from launch to the window answering input, and read the process tree's resident memory",
  },
  {
    id: 'assignment-toggle',
    metric: 'Saving an assignment toggle (p95, set L)',
    target: 'no more than 50 ms',
    kind: 'bench',
    benchId: 'assignment_toggle/save_set_L',
    budgetNs: 50e6,
    note: "criterion reports mean/median with confidence intervals, not p95 — the row is measured as the whole distribution below the budget (the bench file's own reading, D-135); the p95 confirmation stays the reference-machine rerun.",
  },
  {
    id: 'one-project-build',
    metric: 'Building one project with up to 1000 items',
    target: 'no more than 20 ms',
    kind: 'bench',
    benchId: 'project_build/one_project_1000_items',
    budgetNs: 20e6,
  },
  {
    id: 'dirty-recalc',
    metric: 'Dirty recalculation for all projects (set L)',
    target: 'no more than 500 ms, in the background',
    kind: 'bench',
    benchId: 'dirty_recalc/full_pass_set_L',
    budgetNs: 500e6,
  },
  {
    id: 'matrix-scroll',
    metric: 'Matrix scrolling (set L)',
    target: 'at least 50 frames per second; no more than 3000 matrix DOM nodes',
    kind: 'e2e',
  },
  {
    id: 'sync-100-projects',
    metric: 'Sync of 100 projects, files up to 10 KB, SSD',
    target: 'no more than 10 s, not counting antivirus locks',
    kind: 'bench',
    benchId: 'sync_pipeline/full_pass_100_projects',
    budgetNs: 10e9,
  },
  {
    id: 'scan-100k-folders',
    metric: 'Scan of 100,000 folders on an SSD',
    target: 'no more than 30 s; UI input response no more than 100 ms',
    kind: 'bench',
    benchId: 'scan_walk/walk_100k_folders',
    budgetNs: 30e9,
    note: 'the walk half is measured by the bench; the "UI input response no more than 100 ms" half has no automated coverage (NFR-015\'s standing evidence is the S2 manual walk\'s responsiveness observation) — not covered by this workflow.',
  },
  {
    id: 'memory-rss',
    metric: 'Memory (RSS, set L)',
    target: 'no more than 400 MB',
    kind: 'manual',
    manualPointer:
      "docs/manual-smoke.md item 7 — the same manual run as the startup row: the process tree's resident memory with the L world loaded and the first recalculation settled",
  },
]

/**
 * The three diagnostic benches the crate runs beside the five budget
 * rows (attribution, not §12.2 rows): recorded by the extraction and
 * listed in the report without verdicts.
 */
export const DIAGNOSTIC_BENCHES = [
  {
    benchId: 'assignment_toggle/noop_same_variant_set_L',
    label: 'the no-op path alone (the current-row read and the early return)',
  },
  {
    benchId: 'dirty_recalc/snapshot_read_set_L',
    label: 'the read-transaction half of the dirty pass',
  },
  {
    benchId: 'sync_pipeline/fs_phases_100_projects',
    label: 'the fs half of the sync pass (preflight, backups, writes)',
  },
]

/** The bench rows of the §12.2 table (kind 'bench'), in table order. */
export function benchRows() {
  return ROWS.filter((row) => row.kind === 'bench')
}

/** The row a bench id belongs to, or undefined for a diagnostic id. */
export function rowForBenchId(benchId) {
  return ROWS.find((row) => row.benchId === benchId)
}

/** All bench ids the extraction expects: budget rows then diagnostics. */
export function allBenchIds() {
  return [...benchRows().map((row) => row.benchId), ...DIAGNOSTIC_BENCHES.map((d) => d.benchId)]
}

/**
 * The unit a nanosecond value renders in (criterion's own thresholds:
 * ns under 1e3, then µs, ms, s).
 */
export function nsUnit(ns) {
  if (!Number.isFinite(ns)) {
    throw new InputError(`cannot format a non-finite duration: ${String(ns)}`)
  }
  const abs = Math.abs(ns)
  if (abs < 1e3) return 'ns'
  if (abs < 1e6) return 'µs'
  if (abs < 1e9) return 'ms'
  return 's'
}

const UNIT_FACTORS = { ns: 1, µs: 1e3, ms: 1e6, s: 1e9 }

/**
 * The bare number of a nanosecond value in a GIVEN unit — so a row's
 * mean and its confidence bounds render in one consistent unit
 * (the mean's), even when a bound alone would have crossed a
 * threshold.
 */
export function formatValueInUnit(ns, unit) {
  if (!Number.isFinite(ns)) {
    throw new InputError(`cannot format a non-finite duration: ${String(ns)}`)
  }
  const factor = UNIT_FACTORS[unit]
  if (factor === undefined) {
    throw new InputError(`unknown duration unit: ${String(unit)}`)
  }
  return sigDigits(ns / factor)
}

/**
 * Formats a nanosecond value the way D-135 recorded the budget
 * numbers ("12.19 ms", "383.4 ms", "297.0 ms"): four significant
 * digits, trailing zeros trimmed but at least one decimal place kept,
 * the unit chosen by magnitude.
 *
 * @throws {InputError} on a non-finite value (a NaN or Infinity must
 * never reach a report as a number).
 */
export function formatNs(ns) {
  const unit = nsUnit(ns)
  return `${formatValueInUnit(ns, unit)} ${unit}`
}

/** Four significant digits, trailing zeros trimmed, one decimal kept. */
function sigDigits(n) {
  let text = n.toPrecision(4)
  if (text.includes('.')) {
    text = text.replace(/0+$/, '')
    if (text.endsWith('.')) {
      text += '0'
    }
  } else {
    text += '.0'
  }
  return text
}

/** The script cannot judge this input: loud, never a silent pass. */
export class InputError extends Error {}
