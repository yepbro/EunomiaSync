// Unit tests for the report assembly and gate (report.mjs) — the
// pre-release performance workflow's deliverable half (T-237, D-527).
// Zero dependencies on purpose: `node --test` runs them, in CI (lint
// job) and in the workflow's report job.
//
// The oracles are the recorded readings, not mirrors of the code:
// - D-135's landing format: a bench row is inside its budget only
//   when the whole confidence interval is (the wide-CI case — point
//   inside, CI upper out — is over budget, red, not a pass);
// - the card's proof boundary: the two manual rows are
//   unconfirmed-pending-manual-verdict with the docs/manual-smoke.md
//   item 7 pointer, never numbers; the machine-class caveat names the
//   §12.2 reference machine and says the runner is not it;
// - the e2e row's gate is the spec's own asserts (exit status), and a
//   spec that passed but printed no report line is UNMEASURED — the
//   number is the deliverable, its absence is not a pass;
// - the gate reddens on over budget / failed / unmeasured rows and
//   never on the manual rows.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  MANUAL_VERDICT,
  assembleReport,
  benchRowEvidence,
  e2eRowEvidence,
  gatePasses,
  readEvidenceHalf,
  renderJson,
  renderMarkdown,
  validateHalves,
} from './report.mjs'
import { InputError, ROWS, benchRows } from './targets.mjs'

const script = fileURLToPath(new URL('./report.mjs', import.meta.url))

const MACHINE = {
  platform: 'linux',
  release: '6.8.0-1019',
  cpuCount: 4,
  totalMemoryBytes: 17_179_869_184,
}

/** The default measured estimates per bench id (D-135-class numbers,
 * every budget row comfortably inside its budget). */
const MEASURED = {
  'assignment_toggle/save_set_L': [842_100, 810_000, 880_000],
  'project_build/one_project_1000_items': [12_190_000, 12_060_000, 12_350_000],
  'dirty_recalc/full_pass_set_L': [383_400_000, 380_700_000, 385_700_000],
  'sync_pipeline/full_pass_100_projects': [6_200_000_000, 6_000_000_000, 6_500_000_000],
  'scan_walk/walk_100k_folders': [14_000_000_000, 13_000_000_000, 15_000_000_000],
  'assignment_toggle/noop_same_variant_set_L': [90_000, 88_000, 92_000],
  'dirty_recalc/snapshot_read_set_L': [297_000_000, 295_200_000, 300_900_000],
  'sync_pipeline/fs_phases_100_projects': [4_100_000_000, 4_000_000_000, 4_300_000_000],
}

/** A benches-results.json document over the default estimates. */
function benchesDoc(overrides = {}) {
  const benches = {}
  for (const [benchId, [point, lower, upper]] of Object.entries({ ...MEASURED, ...overrides })) {
    benches[benchId] =
      point === 'missing' || point === 'invalid'
        ? { status: point, reason: `${benchId} ${point}` }
        : {
            status: 'measured',
            row: null,
            mean: { pointNs: point, ciLowerNs: lower, ciUpperNs: upper },
            median: { pointNs: point, ciLowerNs: lower, ciUpperNs: upper },
          }
  }
  return { criterionDir: 'target/criterion', machine: MACHINE, benches }
}

/**
 * A benches-results.json whose run died before ANY bench measured: the
 * file exists, the machine facts exist (the extractor always writes
 * them), and every entry is 'missing' — the round-2 review's P2 case:
 * the report must not claim the benches ran.
 */
function nothingMeasuredBenchesDoc() {
  const benches = {}
  for (const benchId of Object.keys(MEASURED)) {
    benches[benchId] = { status: 'missing', row: null }
  }
  return { criterionDir: 'target/criterion', machine: MACHINE, benches }
}

/** An fps-results.json document. */
function fpsDoc({ specExit = 0, status = 'measured', fps = 62.9 } = {}) {
  return {
    spec: 'e2e/matrix-scroll-perf.spec.ts',
    specExit,
    machine: MACHINE,
    status,
    matches: status === 'measured' ? 1 : 0,
    sample:
      status === 'measured' ? { frames: 904, travelPx: 1800, windowMs: 14364, fps } : undefined,
  }
}

function halves({ benches = benchesDoc(), fps = fpsDoc() } = {}) {
  return {
    benchesHalf: { status: 'ok', data: benches },
    fpsHalf: { status: 'ok', data: fps },
    run: { url: 'https://example/runs/1', ref: 'main', generatedAt: '2026-12-07T12:00:00Z' },
  }
}

// ---------------------------------------------------------------------------
// readEvidenceHalf.

test('readEvidenceHalf: absent is data, garbage is loud', () => {
  const root = mkdtempSync(join(tmpdir(), 'perf-report-'))
  try {
    const absent = readEvidenceHalf(join(root, 'no-such.json'), 'benches')
    assert.equal(absent.status, 'half-missing')
    assert.match(absent.reason, /the benches evidence file is absent/)

    const garbage = join(root, 'garbage.json')
    writeFileSync(garbage, '{ not json')
    assert.throws(() => readEvidenceHalf(garbage, 'fps'), InputError)

    const array = join(root, 'array.json')
    writeFileSync(array, '[]')
    assert.throws(() => readEvidenceHalf(array, 'fps'), InputError)

    const good = join(root, 'good.json')
    writeFileSync(good, JSON.stringify({ specExit: 0 }))
    assert.deepEqual(readEvidenceHalf(good, 'fps'), { status: 'ok', data: { specExit: 0 } })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// The verdict rules.

test('benchRowEvidence: within, over, the boundary, and the wide CI', () => {
  const build = benchRows().find((row) => row.id === 'one-project-build')
  const at = (point, lower, upper) => ({
    mean: { pointNs: point, ciLowerNs: lower, ciUpperNs: upper },
    median: { pointNs: point, ciLowerNs: lower, ciUpperNs: upper },
  })

  // D-135's own landing numbers: the whole interval inside.
  const within = benchRowEvidence(build, {
    'project_build/one_project_1000_items': {
      status: 'measured',
      ...at(12_190_000, 12_060_000, 12_350_000),
    },
  })
  assert.equal(within.verdict, 'within-budget')
  assert.equal(within.meanNs, 12_190_000)

  // The CI upper bound exactly AT the budget is inside (<=).
  const boundary = benchRowEvidence(build, {
    'project_build/one_project_1000_items': { status: 'measured', ...at(19e6, 18e6, 20e6) },
  })
  assert.equal(boundary.verdict, 'within-budget')

  // The point estimate inside, the CI upper out: OVER budget — the
  // recorded reading (a wide CI is unconfirmed, not a pass).
  const wide = benchRowEvidence(build, {
    'project_build/one_project_1000_items': { status: 'measured', ...at(18e6, 12e6, 21e6) },
  })
  assert.equal(wide.verdict, 'over-budget')

  // Everything over.
  const over = benchRowEvidence(build, {
    'project_build/one_project_1000_items': { status: 'measured', ...at(25e6, 24e6, 26e6) },
  })
  assert.equal(over.verdict, 'over-budget')
})

test('benchRowEvidence: missing, invalid, no entry, half-missing', () => {
  const scan = benchRows().find((row) => row.id === 'scan-100k-folders')
  const benches = { 'scan_walk/walk_100k_folders': { status: 'missing' } }
  assert.equal(benchRowEvidence(scan, benches).verdict, 'unmeasured')
  assert.match(benchRowEvidence(scan, benches).reason, /no estimates\.json/)

  const invalid = {
    'scan_walk/walk_100k_folders': { status: 'invalid', reason: 'not parsable JSON: x' },
  }
  const invalidEvidence = benchRowEvidence(scan, invalid)
  assert.equal(invalidEvidence.verdict, 'unmeasured')
  assert.match(invalidEvidence.reason, /not parsable JSON/)

  assert.equal(benchRowEvidence(scan, {}).verdict, 'unmeasured')
  assert.match(benchRowEvidence(scan, {}).reason, /no entry for/)

  const half = benchRowEvidence(scan, undefined, 'the benches evidence file is absent (x)')
  assert.equal(half.verdict, 'unmeasured')
  assert.match(half.reason, /absent/)
})

test("e2eRowEvidence: the spec's exit is the gate; the line is the evidence", () => {
  const passed = e2eRowEvidence(fpsDoc({ specExit: 0 }))
  assert.equal(passed.verdict, 'within-budget')
  assert.equal(passed.fps, 62.9)
  assert.match(passed.reason, /asserted/)

  const failed = e2eRowEvidence(fpsDoc({ specExit: 1, fps: 41.8 }))
  assert.equal(failed.verdict, 'failed')
  assert.equal(failed.fps, 41.8)
  assert.match(failed.reason, /exit 1/)

  // A spec that passed but printed no report line: UNMEASURED — the
  // number is the deliverable, its absence is not a pass.
  const noLine = e2eRowEvidence(fpsDoc({ specExit: 0, status: 'missing' }))
  assert.equal(noLine.verdict, 'unmeasured')
  assert.match(noLine.reason, /no \[matrix-scroll-perf\] report line/)

  const half = e2eRowEvidence(undefined, 'the fps evidence file is absent (x)')
  assert.equal(half.verdict, 'unmeasured')
})

// ---------------------------------------------------------------------------
// assembleReport — the whole table.

test('assembleReport: the happy path — the eight rows and their verdicts', () => {
  const report = assembleReport(halves())
  assert.equal(report.rows.length, 8)
  const byId = new Map(report.rows.map((row) => [row.id, row]))
  // Spec-table order.
  assert.deepEqual(
    report.rows.map((row) => row.id),
    ROWS.map((row) => row.id),
  )
  // The two manual rows: unconfirmed, with the item 7 pointer.
  for (const id of ['startup', 'memory-rss']) {
    assert.equal(byId.get(id).verdict, MANUAL_VERDICT, id)
    assert.match(byId.get(id).manualPointer, /docs\/manual-smoke\.md item 7/)
  }
  // The five bench rows and the e2e row: within budget, runner-class.
  for (const id of [
    'assignment-toggle',
    'one-project-build',
    'dirty-recalc',
    'sync-100-projects',
    'scan-100k-folders',
    'matrix-scroll',
  ]) {
    assert.equal(byId.get(id).verdict, 'within-budget', id)
  }
  assert.equal(byId.get('one-project-build').meanNs, 12_190_000)
  assert.equal(byId.get('matrix-scroll').fps, 62.9)
  // The notes the rows carry (the p95 note, the scan UI half note).
  assert.match(byId.get('assignment-toggle').note, /p95/)
  assert.match(byId.get('scan-100k-folders').note, /100 ms/)
  // The diagnostics: all three measured, no verdicts.
  assert.equal(report.diagnostics.length, 3)
  for (const diagnostic of report.diagnostics) {
    assert.equal(diagnostic.status, 'measured', diagnostic.benchId)
    assert.equal(diagnostic.verdict, undefined)
  }
  // The run stamp and the machine-class facts.
  assert.equal(report.run.ref, 'main')
  assert.equal(report.machineClass.isReferenceMachine, false)
  assert.equal(report.machineClass.referenceMachine, '4 cores, 16 GB RAM, SSD')
  assert.deepEqual(report.machineClass.benchesMachine, MACHINE)
  assert.match(report.machineClass.caveat, /reference machine/)
  assert.match(report.machineClass.caveat, /manual-smoke\.md item 7/)
  // What ran is derived from measured evidence, not file presence.
  assert.deepEqual(report.ran, { benches: true, fps: true })
})

test('assembleReport: an evidence file that measured nothing is not a run (the round-2 P2)', () => {
  // The benches file exists with machine facts, but every bench is
  // 'missing' (the run died before any target measured): the header
  // and the closing must not claim the benches ran.
  const report = assembleReport({
    benchesHalf: { status: 'ok', data: nothingMeasuredBenchesDoc() },
    fpsHalf: { status: 'ok', data: fpsDoc() },
  })
  assert.deepEqual(report.ran, { benches: false, fps: true })
  const markdown = renderMarkdown(report)
  // The header names ONLY the half that measured.
  assert.match(markdown, /the measurements ran on GitHub-hosted runners — the fps spec on /)
  assert.doesNotMatch(markdown, /the benches on /)
  // The closing likewise.
  assert.match(markdown, /the fps spec ran,/)
  assert.doesNotMatch(markdown, /the benches ran/)
  // And the fps-only mirror of the round-1 P3-5 case.
  const fpsOnly = renderMarkdown(
    assembleReport({
      benchesHalf: { status: 'half-missing', reason: 'the benches evidence file is absent (x)' },
      fpsHalf: { status: 'ok', data: fpsDoc() },
    }),
  )
  assert.match(fpsOnly, /the fps spec ran,/)
  assert.doesNotMatch(fpsOnly, /the benches ran/)
})

test('assembleReport: a spec that ran and failed still counts as a run', () => {
  // 'measured' (the report line printed) with a nonzero exit: the spec
  // RAN — the row is 'failed', but the run happened and the closing
  // says so.
  const report = assembleReport({
    benchesHalf: { status: 'ok', data: benchesDoc() },
    fpsHalf: { status: 'ok', data: fpsDoc({ specExit: 1, fps: 41.8 }) },
  })
  assert.deepEqual(report.ran, { benches: true, fps: true })
  assert.match(renderMarkdown(report), /the benches ran and the fps spec ran,/)
})

test('assembleReport: neither half measured anything', () => {
  const report = assembleReport({
    benchesHalf: { status: 'ok', data: nothingMeasuredBenchesDoc() },
    fpsHalf: { status: 'ok', data: fpsDoc({ specExit: 1, status: 'missing' }) },
  })
  assert.deepEqual(report.ran, { benches: false, fps: false })
  const markdown = renderMarkdown(report)
  assert.match(markdown, /no measurement half reported in this dispatch, so no runner-class/)
  assert.match(markdown, /This dispatch produced NO measurement evidence/)
})

test('assembleReport: an absent benches half — five unmeasured rows, the rest unaffected', () => {
  const report = assembleReport({
    benchesHalf: {
      status: 'half-missing',
      reason: 'the benches evidence file is absent (perf-benches/benches-results.json)',
    },
    fpsHalf: { status: 'ok', data: fpsDoc() },
  })
  const byId = new Map(report.rows.map((row) => [row.id, row]))
  for (const id of [
    'assignment-toggle',
    'one-project-build',
    'dirty-recalc',
    'sync-100-projects',
    'scan-100k-folders',
  ]) {
    assert.equal(byId.get(id).verdict, 'unmeasured', id)
    assert.match(byId.get(id).reason, /absent/)
  }
  assert.equal(byId.get('matrix-scroll').verdict, 'within-budget')
  assert.equal(byId.get('startup').verdict, MANUAL_VERDICT)
  for (const diagnostic of report.diagnostics) {
    assert.equal(diagnostic.status, 'unmeasured')
  }
  assert.equal(report.machineClass.benchesMachine, undefined)
})

test('assembleReport: an absent fps half — the e2e row unmeasured', () => {
  const report = assembleReport({
    benchesHalf: { status: 'ok', data: benchesDoc() },
    fpsHalf: {
      status: 'half-missing',
      reason: 'the fps evidence file is absent (perf-fps/fps-results.json)',
    },
  })
  const e2e = report.rows.find((row) => row.id === 'matrix-scroll')
  assert.equal(e2e.verdict, 'unmeasured')
  assert.match(e2e.reason, /absent/)
  assert.equal(report.machineClass.fpsMachine, undefined)
})

test('assembleReport: one bench target missing from an otherwise good run', () => {
  const benches = benchesDoc()
  benches.benches['sync_pipeline/full_pass_100_projects'] = { status: 'missing' }
  const report = assembleReport({ ...halves(), benchesHalf: { status: 'ok', data: benches } })
  const sync = report.rows.find((row) => row.id === 'sync-100-projects')
  assert.equal(sync.verdict, 'unmeasured')
  assert.match(sync.reason, /no estimates\.json for sync_pipeline\/full_pass_100_projects/)
})

// ---------------------------------------------------------------------------
// The gate.

test('gatePasses: the manual rows never gate; every other verdict does', () => {
  assert.equal(gatePasses(assembleReport(halves())), true)

  const over = benchesDoc({ 'project_build/one_project_1000_items': [25e6, 24e6, 26e6] })
  assert.equal(
    gatePasses(assembleReport({ ...halves(), benchesHalf: { status: 'ok', data: over } })),
    false,
  )

  const failedSpec = fpsDoc({ specExit: 1 })
  assert.equal(
    gatePasses(assembleReport({ ...halves(), fpsHalf: { status: 'ok', data: failedSpec } })),
    false,
  )

  const noLine = fpsDoc({ specExit: 0, status: 'missing' })
  assert.equal(
    gatePasses(assembleReport({ ...halves(), fpsHalf: { status: 'ok', data: noLine } })),
    false,
  )

  assert.equal(
    gatePasses(
      assembleReport({
        benchesHalf: { status: 'half-missing', reason: 'absent' },
        fpsHalf: { status: 'half-missing', reason: 'absent' },
      }),
    ),
    false,
  )

  // The manual rows alone (everything else green) keep the gate green.
  const onlyManual = assembleReport(halves())
  assert.equal(onlyManual.rows.filter((row) => row.verdict === MANUAL_VERDICT).length, 2)
  assert.equal(gatePasses(onlyManual), true)
})

// ---------------------------------------------------------------------------
// The markdown rendering — the human summary's honesty pins.

test('renderMarkdown: the header, the caveat, the manual rows, the numbers', () => {
  const markdown = renderMarkdown(assembleReport(halves()))
  assert.match(markdown, /^# Pre-release §12\.2 performance metrics \(set L\)/)
  assert.match(
    markdown,
    /run: https:\/\/example\/runs\/1, ref: main, generated: 2026-12-07T12:00:00Z/,
  )
  // The machine-class caveat.
  assert.match(markdown, /NOT the §12\.2 reference machine \(4 cores, 16 GB RAM, SSD\)/)
  assert.match(markdown, /INDICATIVE runner-class evidence/)
  // The manual rows: unconfirmed with the pointer, an em-dash cell —
  // never a number.
  assert.match(
    markdown,
    /— \| \*\*unconfirmed — pending the manual verdict\*\* \(docs\/manual-smoke\.md item 7/,
  )
  // The bench rows' D-135-style numbers.
  assert.match(markdown, /mean 12\.19 ms, CI \[12\.06, 12\.35\]/)
  // The e2e row: the fps number and the spec's gate.
  assert.match(markdown, /62\.9 fps \(frames 904, window 14364 ms\)/)
  assert.match(markdown, /within budget \(CI upper bound at or under the target\)/)
  // The partial-row markers: the toggle and scan rows carry a note,
  // the table marks them, and the legend points at the Notes.
  assert.match(markdown, /\| 2 \| Saving an assignment toggle \(p95, set L\) † /)
  assert.match(markdown, /\| 7 \| Scan of 100,000 folders on an SSD † /)
  assert.match(markdown, /† this row's verdict covers part of its target — see Notes\./)
  // The diagnostics table.
  for (const benchId of [
    'assignment_toggle/noop_same_variant_set_L',
    'dirty_recalc/snapshot_read_set_L',
    'sync_pipeline/fs_phases_100_projects',
  ]) {
    assert.ok(markdown.includes(benchId), benchId)
  }
  // The notes.
  assert.match(markdown, /not p95/)
  assert.match(markdown, /UI input response no more than 100 ms/)
  assert.match(markdown, /a wide CI\s+honestly reads unconfirmed/)
  // The closing section is derived from what ran: both halves here.
  assert.match(markdown, /the benches ran and the fps spec ran,/)
  assert.doesNotMatch(markdown, /NO measurement evidence/)
})

test('renderMarkdown: over budget and unmeasured rows state their verdicts', () => {
  const over = benchesDoc({ 'project_build/one_project_1000_items': [25e6, 24e6, 26e6] })
  const overMarkdown = renderMarkdown(
    assembleReport({ ...halves(), benchesHalf: { status: 'ok', data: over } }),
  )
  // The bound AND the target are both named — the excess is readable,
  // not confusable with a 26 ms overshoot (the round-2 review's P3).
  assert.match(
    overMarkdown,
    /\*\*over budget\*\* \(CI upper bound 26\.0 ms exceeds the 20\.0 ms target\)/,
  )

  const failedSpec = fpsDoc({ specExit: 1, fps: 41.8 })
  const failedMarkdown = renderMarkdown(
    assembleReport({ ...halves(), fpsHalf: { status: 'ok', data: failedSpec } }),
  )
  assert.match(failedMarkdown, /\*\*spec failed\*\*/)
  assert.match(failedMarkdown, /41\.8 fps/)

  const unmeasured = assembleReport({
    benchesHalf: { status: 'half-missing', reason: 'the benches evidence file is absent (x)' },
    fpsHalf: { status: 'half-missing', reason: 'the fps evidence file is absent (x)' },
  })
  const unmeasuredMarkdown = renderMarkdown(unmeasured)
  assert.match(
    unmeasuredMarkdown,
    /\*\*unmeasured\*\* \(the benches evidence file is absent \(x\)\)/,
  )
  assert.match(unmeasuredMarkdown, /\*\*unmeasured\*\* \(the fps evidence file is absent \(x\)\)/)
  // The closing section states the honest fact: NEITHER half ran —
  // the artifact never claims a run that did not happen (P3-5).
  assert.match(unmeasuredMarkdown, /This dispatch produced NO measurement evidence/)
  // One half present: the closing names exactly that half.
  const benchesOnly = renderMarkdown(
    assembleReport({
      benchesHalf: { status: 'ok', data: benchesDoc() },
      fpsHalf: { status: 'half-missing', reason: 'the fps evidence file is absent (x)' },
    }),
  )
  assert.match(benchesOnly, /the benches ran,/)
  assert.doesNotMatch(benchesOnly, /the fps spec ran/)
})

test('renderJson: the machine-readable rows round-trip', () => {
  const parsed = JSON.parse(renderJson(assembleReport(halves())))
  assert.equal(parsed.rows.length, 8)
  assert.equal(parsed.rows[0].verdict, MANUAL_VERDICT)
  assert.equal(parsed.rows[1].meanNs, 842_100)
  assert.equal(parsed.rows[4].fps, 62.9)
  assert.equal(parsed.machineClass.isReferenceMachine, false)
  assert.deepEqual(parsed.ran, { benches: true, fps: true })
  assert.equal(parsed.diagnostics.length, 3)
})

// ---------------------------------------------------------------------------
// The CLI.

function runCli(args) {
  const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })
  assert.equal(result.error, undefined, String(result.error))
  return result
}

function writeInputs(root, { benches, fps } = {}) {
  const benchesPath = join(root, 'benches-results.json')
  const fpsPath = join(root, 'fps-results.json')
  if (benches !== null) {
    writeFileSync(benchesPath, JSON.stringify(benches ?? benchesDoc()))
  }
  if (fps !== null) {
    writeFileSync(fpsPath, JSON.stringify(fps ?? fpsDoc()))
  }
  return { benchesPath, fpsPath }
}

test('CLI: writes both files, --gate passes on a green report', () => {
  const root = mkdtempSync(join(tmpdir(), 'perf-report-'))
  try {
    const { benchesPath, fpsPath } = writeInputs(root)
    const outDir = join(root, 'report')
    const result = runCli([
      '--benches',
      benchesPath,
      '--fps',
      fpsPath,
      '--out-dir',
      outDir,
      '--gate',
      '--run-url',
      'https://example/runs/1',
      '--ref',
      'v1.0.0',
      '--run-at',
      '2026-12-07T12:00:00Z',
    ])
    assert.equal(result.status, 0, result.stderr)
    const parsed = JSON.parse(readFileSync(join(outDir, 'performance-report.json'), 'utf8'))
    assert.equal(parsed.run.ref, 'v1.0.0')
    const markdown = readFileSync(join(outDir, 'performance-report.md'), 'utf8')
    assert.match(markdown, /ref: v1\.0\.0/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('CLI: --gate fails (exit 1) but the report files are still written', () => {
  const root = mkdtempSync(join(tmpdir(), 'perf-report-'))
  try {
    const over = benchesDoc({ 'project_build/one_project_1000_items': [25e6, 24e6, 26e6] })
    const { benchesPath, fpsPath } = writeInputs(root, { benches: over })
    const outDir = join(root, 'report')
    const result = runCli([
      '--benches',
      benchesPath,
      '--fps',
      fpsPath,
      '--out-dir',
      outDir,
      '--gate',
    ])
    assert.equal(result.status, 1, result.stderr)
    assert.match(result.stdout, /one-project-build \(over-budget\)/)
    assert.ok(readFileSync(join(outDir, 'performance-report.md'), 'utf8').length > 0)
    assert.ok(readFileSync(join(outDir, 'performance-report.json'), 'utf8').length > 0)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('CLI: an absent half is data (gate exit 1); garbage input is exit 2; usage is exit 2', () => {
  const root = mkdtempSync(join(tmpdir(), 'perf-report-'))
  try {
    const { benchesPath, fpsPath } = writeInputs(root, { benches: null })
    const outDir = join(root, 'report')
    const absent = runCli([
      '--benches',
      benchesPath,
      '--fps',
      fpsPath,
      '--out-dir',
      outDir,
      '--gate',
    ])
    assert.equal(absent.status, 1, absent.stderr)
    assert.match(absent.stdout, /unmeasured/)
    assert.match(readFileSync(join(outDir, 'performance-report.md'), 'utf8'), /unmeasured/)

    const garbage = join(root, 'garbage.json')
    writeFileSync(garbage, '{ nope')
    const loud = runCli(['--benches', garbage, '--fps', fpsPath, '--out-dir', outDir])
    assert.equal(loud.status, 2)
    assert.match(loud.stderr, /not parsable JSON/)

    // Present and parsable, but not the producer's shape: refused.
    const noBenches = join(root, 'no-benches.json')
    writeFileSync(noBenches, JSON.stringify({ machine: {} }))
    const shape = runCli(['--benches', noBenches, '--fps', fpsPath, '--out-dir', outDir])
    assert.equal(shape.status, 2)
    assert.match(shape.stderr, /no benches object/)

    // A half without machine facts: exit 2 through the CLI, not a
    // TypeError crash (the round-2 review's P3).
    const noMachine = join(root, 'no-machine.json')
    writeFileSync(noMachine, JSON.stringify({ benches: {} }))
    const noMachineRun = runCli(['--benches', noMachine, '--fps', fpsPath, '--out-dir', outDir])
    assert.equal(noMachineRun.status, 2)
    assert.match(noMachineRun.stderr, /no machine facts object/)

    const noExit = join(root, 'no-exit.json')
    writeFileSync(
      noExit,
      JSON.stringify({ status: 'measured', machine: MACHINE, sample: { fps: 1 } }),
    )
    const exitShape = runCli(['--benches', benchesPath, '--fps', noExit, '--out-dir', outDir])
    assert.equal(exitShape.status, 2)
    assert.match(exitShape.stderr, /specExit/)

    // An unwritable output directory (a regular file where the dir
    // should be): exit 2 with the write error, never a silent
    // no-report (the round-2 review's P3, symmetric with the benches
    // CLI's arm).
    const notADir = join(root, 'a-file')
    writeFileSync(notADir, 'x')
    const badOut = runCli([
      '--benches',
      benchesPath,
      '--fps',
      fpsPath,
      '--out-dir',
      join(notADir, 'r'),
    ])
    assert.equal(badOut.status, 2)
    assert.match(badOut.stderr, /cannot write the report/)

    const usage = runCli(['--benches', benchesPath])
    assert.equal(usage.status, 2)
    assert.match(usage.stderr, /usage/)

    const unknown = runCli([
      '--benches',
      benchesPath,
      '--fps',
      fpsPath,
      '--out-dir',
      outDir,
      '--wat',
    ])
    assert.equal(unknown.status, 2)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('validateHalves: a measured fps doc without a finite sample is refused', () => {
  assert.doesNotThrow(() =>
    validateHalves({ status: 'ok', data: benchesDoc() }, { status: 'ok', data: fpsDoc() }),
  )
  assert.doesNotThrow(() =>
    validateHalves(
      { status: 'half-missing', reason: 'x' },
      { status: 'half-missing', reason: 'x' },
    ),
  )
  assert.throws(
    () =>
      validateHalves(
        { status: 'ok', data: benchesDoc() },
        { status: 'ok', data: { specExit: 0, status: 'measured' } },
      ),
    InputError,
  )
  // A non-finite sample value (a string sneaking past a typeof
  // check): the Number.isFinite half of the guard, exercised.
  assert.throws(
    () =>
      validateHalves(
        { status: 'ok', data: benchesDoc() },
        {
          status: 'ok',
          data: {
            specExit: 0,
            status: 'measured',
            machine: MACHINE,
            sample: { frames: 904, travelPx: 1800, windowMs: 14364, fps: '62.9' },
          },
        },
      ),
    InputError,
  )
  assert.throws(
    () => validateHalves({ status: 'ok', data: { benches: 3 } }, { status: 'ok', data: fpsDoc() }),
    InputError,
  )
})

test('validateHalves: a half without well-formed machine facts is refused, not a TypeError', () => {
  // The machine block is handed straight to describeMachine; a half
  // without it must die as InputError (exit 2), never as a raw
  // TypeError outside the documented posture (the round-2 P3).
  assert.throws(
    () => validateHalves({ status: 'ok', data: { benches: {} } }, { status: 'ok', data: fpsDoc() }),
    (error) => {
      assert.ok(error instanceof InputError, error)
      assert.match(error.message, /no machine facts object/)
      return true
    },
  )
  for (const bad of [
    { platform: 'linux', release: '6.8', cpuCount: '4', totalMemoryBytes: 1 },
    { platform: 'linux', release: '6.8', cpuCount: 4, totalMemoryBytes: 'x' },
    { platform: 1, release: '6.8', cpuCount: 4, totalMemoryBytes: 1 },
  ]) {
    assert.throws(
      () =>
        validateHalves(
          { status: 'ok', data: { benches: {}, machine: bad } },
          { status: 'ok', data: fpsDoc() },
        ),
      InputError,
      JSON.stringify(bad),
    )
  }
  assert.throws(
    () =>
      validateHalves(
        { status: 'ok', data: benchesDoc() },
        { status: 'ok', data: { specExit: 0, status: 'measured', sample: { fps: 1 } } },
      ),
    (error) => {
      assert.ok(error instanceof InputError, error)
      assert.match(error.message, /no machine facts object/)
      return true
    },
  )
})
