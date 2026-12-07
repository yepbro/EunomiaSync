// Unit tests for the §12.2 row table (targets.mjs), the machine facts
// (machine.mjs) and the criterion estimates extraction (benches.mjs)
// — the pre-release performance workflow's evidence half (T-237,
// D-527). Zero dependencies on purpose: `node --test` runs them, in
// CI (lint job) and in the workflow's report job.
//
// The oracles are external facts, not mirrors of the code:
// - docs/spec.md's own §12.2 table (the real file is parsed: the
//   eight metrics and targets in ROWS must match it row for row, and
//   the bench rows' budgetNs must equal the target strings' numbers);
// - benches/eunomia-load's own bench sources (the real files are
//   parsed: the benchmark_group/bench_function pairs must equal the
//   table's bench ids exactly — a renamed or added bench reddens
//   here, not silently in a report);
// - criterion 0.8.2's verified estimates.json shape (nanosecond
//   values, mean/median with confidence intervals), built as fixtures
//   by hand from the D-135 numbers' class.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { describeMachine, machineFacts } from './machine.mjs'
import { extractBenches, estimatesPath, readEstimates } from './benches.mjs'
import {
  DIAGNOSTIC_BENCHES,
  InputError,
  ROWS,
  SPEC_REFERENCE_MACHINE,
  allBenchIds,
  benchRows,
  formatNs,
  formatValueInUnit,
  nsUnit,
  rowForBenchId,
} from './targets.mjs'

const script = fileURLToPath(new URL('./benches.mjs', import.meta.url))

// ---------------------------------------------------------------------------
// The spec §12.2 table, parsed from the real file — the row oracle.
const specText = readFileSync(
  fileURLToPath(new URL('../../../docs/spec.md', import.meta.url)),
  'utf8',
)

/** The lines of one spec subsection, between its heading and the next. */
function specSection(title) {
  const lines = specText.split(/\r?\n/)
  const start = lines.findIndex((line) => line.startsWith(`### ${title}`))
  assert.ok(start >= 0, `the spec has a section ${title}`)
  const end = lines.findIndex((line, index) => index > start && /^### /.test(line))
  return lines.slice(start + 1, end === -1 ? undefined : end)
}

/** The (metric, target) rows of the first markdown table in a section. */
function specTableRows(title) {
  const table = specSection(title).filter((line) => line.startsWith('|'))
  return table.slice(2).map((line) => {
    const cells = line.split('|').map((cell) => cell.trim())
    return { metric: cells[1], target: cells[2] }
  })
}

/** The first "no more than N ms|s" clause of a target, in ns. */
function targetNs(target) {
  const match = /no more than (\d+(?:\.\d+)?) (ms|s)\b/.exec(target)
  assert.ok(match !== null, `the target parses: ${target}`)
  const value = Number(match[1])
  return match[2] === 'ms' ? value * 1e6 : value * 1e9
}

// ---------------------------------------------------------------------------
// The bench crate's own sources, parsed — the bench id oracle.
function benchIdsFromSources() {
  const dir = fileURLToPath(new URL('../../../benches/eunomia-load/benches', import.meta.url))
  const ids = []
  for (const file of readdirSync(dir).sort()) {
    if (!file.endsWith('.rs')) continue
    const text = readFileSync(join(dir, file), 'utf8')
    const groups = [...text.matchAll(/\.benchmark_group\("([^"]+)"/g)].map((m) => m[1])
    const functions = [...text.matchAll(/\.bench_function\("([^"]+)"/g)].map((m) => m[1])
    assert.equal(groups.length, 1, `${file} names exactly one benchmark group`)
    for (const fn of functions) {
      ids.push(`${groups[0]}/${fn}`)
    }
  }
  return ids
}

// ---------------------------------------------------------------------------
// A criterion-like estimates fixture over a temp dir.
function writeEstimates(root, benchId, mean, median = mean) {
  const dir = join(root, ...benchId.split('/'), 'new')
  mkdirSync(dir, { recursive: true })
  const estimate = ({ lower, upper, point }) => ({
    confidence_interval: { confidence_level: 0.95, lower_bound: lower, upper_bound: upper },
    point_estimate: point,
    standard_error: 1.0,
  })
  const doc = {
    mean: estimate(mean),
    median: estimate(median),
    median_abs_dev: estimate(mean),
    std_dev: estimate(mean),
    slope: null,
  }
  writeFileSync(join(dir, 'estimates.json'), JSON.stringify(doc, null, 2))
  return join(dir, 'estimates.json')
}

/** The D-135-class numbers for a full happy-path criterion tree. */
function happyFixtures(root) {
  writeEstimates(root, 'project_build/one_project_1000_items', {
    point: 12_190_000,
    lower: 12_060_000,
    upper: 12_350_000,
  })
  writeEstimates(root, 'assignment_toggle/save_set_L', {
    point: 842_100,
    lower: 810_000,
    upper: 880_000,
  })
  writeEstimates(root, 'assignment_toggle/noop_same_variant_set_L', {
    point: 90_000,
    lower: 88_000,
    upper: 92_000,
  })
  writeEstimates(root, 'dirty_recalc/full_pass_set_L', {
    point: 383_400_000,
    lower: 380_700_000,
    upper: 385_700_000,
  })
  writeEstimates(root, 'dirty_recalc/snapshot_read_set_L', {
    point: 297_000_000,
    lower: 295_200_000,
    upper: 300_900_000,
  })
  writeEstimates(root, 'sync_pipeline/full_pass_100_projects', {
    point: 6_200_000_000,
    lower: 6_000_000_000,
    upper: 6_500_000_000,
  })
  writeEstimates(root, 'sync_pipeline/fs_phases_100_projects', {
    point: 4_100_000_000,
    lower: 4_000_000_000,
    upper: 4_300_000_000,
  })
  writeEstimates(root, 'scan_walk/walk_100k_folders', {
    point: 14_000_000_000,
    lower: 13_000_000_000,
    upper: 15_000_000_000,
  })
}

// ---------------------------------------------------------------------------
// targets.mjs — the row table against the spec's own table.

test('ROWS: the eight §12.2 rows match the spec table row for row', () => {
  const specRows = specTableRows('12.2. Performance')
  assert.equal(specRows.length, 8, 'the spec table holds eight rows')
  assert.equal(ROWS.length, 8)
  ROWS.forEach((row, index) => {
    assert.equal(row.metric, specRows[index].metric, `row ${index + 1}'s metric`)
    assert.equal(row.target, specRows[index].target, `row ${index + 1}'s target`)
  })
})

test('ROWS: kinds and order — 2 manual, 1 e2e, 5 bench, in spec order', () => {
  assert.deepEqual(
    ROWS.map((row) => row.id),
    [
      'startup',
      'assignment-toggle',
      'one-project-build',
      'dirty-recalc',
      'matrix-scroll',
      'sync-100-projects',
      'scan-100k-folders',
      'memory-rss',
    ],
  )
  assert.deepEqual(
    ROWS.map((row) => row.kind),
    ['manual', 'bench', 'bench', 'bench', 'e2e', 'bench', 'bench', 'manual'],
  )
})

test('ROWS: the manual rows carry the manual-smoke item 7 pointer, no numbers', () => {
  for (const row of ROWS.filter((r) => r.kind === 'manual')) {
    assert.ok(row.manualPointer.includes('docs/manual-smoke.md item 7'), row.id)
    assert.equal(row.benchId, undefined)
    assert.equal(row.budgetNs, undefined)
  }
})

test("ROWS: every bench row's budgetNs equals its spec target's number", () => {
  const specRows = specTableRows('12.2. Performance')
  for (const row of benchRows()) {
    const specRow = specRows.find((candidate) => candidate.metric === row.metric)
    assert.ok(specRow !== undefined, row.id)
    assert.equal(row.budgetNs, targetNs(specRow.target), `${row.id}'s budget vs the spec target`)
  }
  // The parsed conversions themselves are pinned, so a broken parser
  // cannot green this test through a shared mistake on both sides.
  assert.deepEqual(
    benchRows().map((row) => row.budgetNs),
    [50e6, 20e6, 500e6, 10e9, 30e9],
  )
})

test("bench ids: the table equals the bench crate's own group/function pairs", () => {
  const fromSources = benchIdsFromSources().sort()
  assert.deepEqual(allBenchIds().sort(), fromSources)
  // The five budget rows are the crate's five budget benches; the
  // three diagnostics are the rest (D-135/T-138/T-139's layout).
  assert.deepEqual(
    benchRows().map((row) => row.benchId),
    [
      'assignment_toggle/save_set_L',
      'project_build/one_project_1000_items',
      'dirty_recalc/full_pass_set_L',
      'sync_pipeline/full_pass_100_projects',
      'scan_walk/walk_100k_folders',
    ],
  )
  assert.equal(DIAGNOSTIC_BENCHES.length, 3)
  assert.equal(rowForBenchId('scan_walk/walk_100k_folders').id, 'scan-100k-folders')
  assert.equal(rowForBenchId('dirty_recalc/snapshot_read_set_L'), undefined)
  assert.equal(SPEC_REFERENCE_MACHINE, '4 cores, 16 GB RAM, SSD')
})

// ---------------------------------------------------------------------------
// targets.mjs — formatNs (the D-135 number style, pinned by literals).

test('formatNs: the D-135 landing style, pinned', () => {
  assert.equal(formatNs(12_190_000), '12.19 ms')
  assert.equal(formatNs(383_400_000), '383.4 ms')
  assert.equal(formatNs(297_000_000), '297.0 ms')
  assert.equal(formatNs(8_500_000_000), '8.5 s')
  assert.equal(formatNs(6_200_000_000), '6.2 s')
  assert.equal(formatNs(14_000_000_000), '14.0 s')
  assert.equal(formatNs(842_100), '842.1 µs')
  assert.equal(formatNs(45_000), '45.0 µs')
  assert.equal(formatNs(1_000), '1.0 µs')
  assert.equal(formatNs(999), '999.0 ns')
  assert.equal(formatNs(0), '0.0 ns')
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.throws(() => formatNs(bad), InputError, String(bad))
  }
})

test("nsUnit / formatValueInUnit: one consistent unit per row (the mean's)", () => {
  // Criterion's own thresholds.
  assert.equal(nsUnit(999), 'ns')
  assert.equal(nsUnit(1_000), 'µs')
  assert.equal(nsUnit(999_999), 'µs')
  assert.equal(nsUnit(1e6), 'ms')
  assert.equal(nsUnit(999_999_999), 'ms')
  assert.equal(nsUnit(1e9), 's')
  // The bare numbers, in a given unit.
  assert.equal(formatValueInUnit(12_060_000, 'ms'), '12.06')
  assert.equal(formatValueInUnit(810_000, 'µs'), '810.0')
  assert.equal(formatValueInUnit(1_010_000_000, 's'), '1.01')
  // A bound that alone would cross a unit threshold stays in the
  // row's unit: 1.01 s rendered in ms is 1010.0, not '1.010 s'.
  assert.equal(formatValueInUnit(1_010_000_000, 'ms'), '1010.0')
  assert.equal(formatValueInUnit(999_000_000, 'ms'), '999.0')
  assert.throws(() => formatValueInUnit(1, 'parsec'), InputError)
  assert.throws(() => nsUnit(Number.NaN), InputError)
})

// ---------------------------------------------------------------------------
// machine.mjs.

test('machineFacts: the real machine reports finite, complete facts', () => {
  const facts = machineFacts()
  // The platform is whatever the host reports (the report states it,
  // never assumes it) — the contract is a non-empty string, not a
  // specific OS, so the suite stays portable to every dev host.
  assert.equal(typeof facts.platform, 'string')
  assert.ok(facts.platform.length > 0)
  assert.ok(facts.cpuCount >= 1)
  assert.ok(facts.totalMemoryBytes > 0)
  assert.equal(typeof facts.release, 'string')
})

test('describeMachine: the report header line, pinned on injected facts', () => {
  const base = {
    platform: 'linux',
    release: '6.8.0-1019',
    cpuCount: 4,
    totalMemoryBytes: 17_179_869_184,
  }
  // No runner identity (a local invocation): no parenthetical.
  assert.equal(describeMachine(base), 'linux 6.8.0-1019, 4 CPUs, 16.0 GB RAM')
  assert.equal(
    describeMachine({ ...base, runnerName: 'runner-01', runnerImage: 'ubuntu24' }),
    'linux 6.8.0-1019, 4 CPUs, 16.0 GB RAM (GitHub runner "runner-01", image ubuntu24)',
  )
  // Only the image, no runner name: the parenthetical adapts.
  assert.equal(
    describeMachine({ ...base, runnerImage: 'ubuntu24' }),
    'linux 6.8.0-1019, 4 CPUs, 16.0 GB RAM (image ubuntu24)',
  )
  // A sub-10 GiB machine keeps two significant digits.
  const small = { ...base, totalMemoryBytes: 8 * 2 ** 30 }
  assert.equal(describeMachine(small), 'linux 6.8.0-1019, 4 CPUs, 8.0 GB RAM')
})

test('machineFacts: injected os/env — runner fields only when the environment has them', () => {
  const osLike = {
    platform: () => 'linux',
    release: () => '6.8.0-1019',
    cpus: () => [{}, {}, {}, {}],
    totalmem: () => 17_179_869_184,
  }
  const withRunner = machineFacts(osLike, { RUNNER_NAME: 'runner-01', ImageOS: 'ubuntu24' })
  assert.deepEqual(withRunner, {
    platform: 'linux',
    release: '6.8.0-1019',
    cpuCount: 4,
    totalMemoryBytes: 17_179_869_184,
    runnerName: 'runner-01',
    runnerImage: 'ubuntu24',
  })
  const bare = machineFacts(osLike, {})
  assert.equal(bare.runnerName, undefined)
  assert.equal(bare.runnerImage, undefined)
  // A cpus() that is not an array (never on a real machine) records
  // 0 CPUs rather than guessing.
  const noCpus = machineFacts({ ...osLike, cpus: () => undefined }, {})
  assert.equal(noCpus.cpuCount, 0)
})

// ---------------------------------------------------------------------------
// benches.mjs — the extraction.

test("estimatesPath: criterion's layout, group and function as directories", () => {
  assert.equal(
    estimatesPath('target/criterion', 'project_build/one_project_1000_items'),
    join('target/criterion', 'project_build', 'one_project_1000_items', 'new', 'estimates.json'),
  )
})

test('readEstimates: measured, missing, invalid — the three honest verdicts', () => {
  const root = mkdtempSync(join(tmpdir(), 'perf-benches-'))
  try {
    const path = writeEstimates(root, 'assignment_toggle/save_set_L', {
      point: 842_100,
      lower: 810_000,
      upper: 880_000,
    })
    const measured = readEstimates(root, 'assignment_toggle/save_set_L')
    assert.equal(measured.status, 'measured')
    assert.deepEqual(measured.mean, { pointNs: 842_100, ciLowerNs: 810_000, ciUpperNs: 880_000 })

    assert.deepEqual(readEstimates(root, 'scan_walk/walk_100k_folders'), { status: 'missing' })

    writeFileSync(path, '{ not json')
    const invalid = readEstimates(root, 'assignment_toggle/save_set_L')
    assert.equal(invalid.status, 'invalid')
    assert.match(invalid.reason, /not parsable JSON/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('readEstimates: a malformed estimate half is invalid, never a number', () => {
  const root = mkdtempSync(join(tmpdir(), 'perf-benches-'))
  try {
    const dir = join(root, 'dirty_recalc', 'full_pass_set_L', 'new')
    mkdirSync(dir, { recursive: true })
    const write = (doc) => writeFileSync(join(dir, 'estimates.json'), JSON.stringify(doc))

    // The mean estimate is not an object.
    write({ mean: 12, median: {} })
    assert.equal(readEstimates(root, 'dirty_recalc/full_pass_set_L').status, 'invalid')
    // A non-number point estimate.
    write({ mean: { point_estimate: '12', confidence_interval: {} }, median: {} })
    assert.equal(readEstimates(root, 'dirty_recalc/full_pass_set_L').status, 'invalid')
    // A missing confidence interval.
    write({ mean: { point_estimate: 12 }, median: {} })
    assert.equal(readEstimates(root, 'dirty_recalc/full_pass_set_L').status, 'invalid')
    // An inverted interval.
    write({
      mean: { point_estimate: 12, confidence_interval: { lower_bound: 20, upper_bound: 10 } },
      median: {},
    })
    const inverted = readEstimates(root, 'dirty_recalc/full_pass_set_L')
    assert.equal(inverted.status, 'invalid')
    assert.match(inverted.reason, /inverted/)

    // A NON-FINITE number: a JSON file carrying 1e999 parses into
    // Infinity, and an Infinity must never reach a report as a
    // number — the Number.isFinite half of the guard, exercised for
    // real (a typeof check alone would pass it through). The JSON is
    // written as the raw text a drifted criterion output would be,
    // not through a JS number literal (which cannot even spell the
    // value without losing precision).
    writeFileSync(
      join(dir, 'estimates.json'),
      '{"mean":{"point_estimate":1e999,"confidence_interval":{"lower_bound":0,"upper_bound":1e999}},"median":{}}',
    )
    const infinite = readEstimates(root, 'dirty_recalc/full_pass_set_L')
    assert.equal(infinite.status, 'invalid')
    assert.match(infinite.reason, /not a finite number/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('extractBenches: the happy path measures all eight ids', () => {
  const root = mkdtempSync(join(tmpdir(), 'perf-benches-'))
  try {
    happyFixtures(root)
    const results = extractBenches(root, {
      platform: 'linux',
      release: '6.8',
      cpuCount: 4,
      totalMemoryBytes: 1,
    })
    assert.equal(results.criterionDir, root)
    assert.deepEqual(results.machine, {
      platform: 'linux',
      release: '6.8',
      cpuCount: 4,
      totalMemoryBytes: 1,
    })
    assert.equal(Object.keys(results.benches).length, 8)
    for (const [benchId, entry] of Object.entries(results.benches)) {
      assert.equal(entry.status, 'measured', benchId)
      assert.equal(typeof entry.mean.pointNs, 'number')
    }
    assert.equal(results.benches['project_build/one_project_1000_items'].row, 'one-project-build')
    assert.equal(results.benches['dirty_recalc/snapshot_read_set_L'].row, null)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('extractBenches: a run that produced nothing is all-missing, not an error', () => {
  const root = mkdtempSync(join(tmpdir(), 'perf-benches-'))
  try {
    const results = extractBenches(root)
    assert.equal(Object.keys(results.benches).length, 8)
    for (const entry of Object.values(results.benches)) {
      assert.equal(entry.status, 'missing')
    }
    assert.ok(results.machine.cpuCount >= 1)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('CLI: extraction over a fixture tree, exit 0 and a written file', () => {
  const root = mkdtempSync(join(tmpdir(), 'perf-benches-'))
  try {
    happyFixtures(root)
    const out = join(root, 'benches-results.json')
    const result = spawnSync(process.execPath, [script, '--criterion-dir', root, '--out', out], {
      encoding: 'utf8',
    })
    assert.equal(result.error, undefined, String(result.error))
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /all 8 bench ids measured/)
    const parsed = JSON.parse(readFileSync(out, 'utf8'))
    assert.equal(parsed.benches['scan_walk/walk_100k_folders'].status, 'measured')
    assert.equal(parsed.benches['scan_walk/walk_100k_folders'].row, 'scan-100k-folders')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('CLI: partial evidence is data (exit 0), usage and non-directory are exit 2', () => {
  const root = mkdtempSync(join(tmpdir(), 'perf-benches-'))
  try {
    const out = join(root, 'benches-results.json')
    // One target's estimates present, the rest absent: the extraction
    // exits 0 and records the seven missing.
    writeEstimates(root, 'scan_walk/walk_100k_folders', { point: 1, lower: 1, upper: 1 })
    const partial = spawnSync(process.execPath, [script, '--criterion-dir', root, '--out', out], {
      encoding: 'utf8',
    })
    assert.equal(partial.status, 0, partial.stderr)
    assert.match(partial.stdout, /7 of 8 bench ids not measured/)

    // Missing required flags.
    const usage = spawnSync(process.execPath, [script, '--out', out], { encoding: 'utf8' })
    assert.equal(usage.status, 2)
    assert.match(usage.stderr, /usage/)

    // An unknown flag.
    const unknown = spawnSync(process.execPath, [script, '--benches', 'x'], { encoding: 'utf8' })
    assert.equal(unknown.status, 2)

    // A criterion dir that is a file, not a directory.
    const filePath = join(root, 'a-file')
    writeFileSync(filePath, 'x')
    const notDir = spawnSync(
      process.execPath,
      [script, '--criterion-dir', filePath, '--out', out],
      { encoding: 'utf8' },
    )
    assert.equal(notDir.status, 2)
    assert.match(notDir.stderr, /is not a directory/)

    // An unwritable output: --out under a regular file (ENOTDIR) is
    // a loud exit 2, never a silent no-write.
    const badOut = spawnSync(
      process.execPath,
      [script, '--criterion-dir', root, '--out', join(filePath, 'sub', 'benches-results.json')],
      { encoding: 'utf8' },
    )
    assert.equal(badOut.status, 2)
    assert.match(badOut.stderr, /cannot write/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
