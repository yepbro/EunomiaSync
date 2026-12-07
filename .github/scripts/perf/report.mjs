#!/usr/bin/env node
// The report assembly and gate for the pre-release performance
// workflow (T-237, D-527): joins the two evidence halves (the
// criterion extraction's benches-results.json and the e2e job's
// fps-results.json) over the §12.2 row table (targets.mjs) and writes
// the deliverable — `performance-report.md` (the human summary) and
// `performance-report.json` (the same rows, machine-readable).
//
// HONESTY RULES BAKED IN (the card's proof boundary; rule 11):
// - the two manual rows (startup, memory) are stated as
//   unconfirmed-pending-manual-verdict with the docs/manual-smoke.md
//   item 7 pointer — never a number;
// - the machine-class caveat is stated in the header: a GitHub-hosted
//   runner is NOT the §12.2 reference machine, so runner-measured rows
//   are indicative (runner-class) evidence and the §15.5 confirmation
//   stays the reference-machine run (D-135's standing reading);
// - the verdict basis for a bench row is the whole confidence
//   interval (D-135's landing format: the interval inside the budget);
// - an unmeasured row is unconfirmed, not a pass — the gate says so
//   loudly.
//
// With `--gate` the exit code is the attention signal: 1 when any
// runner-measured row is not within budget (over budget, failed spec,
// or unmeasured — including a missing evidence half); 0 when every
// runner-measured row is within budget. The manual rows never gate
// (they are the reference-machine manual verdict's business). The
// report files are written BEFORE the gate verdict: the honest record
// outranks the color.
//
// Exit codes: 0 — report written, gate passed (or not requested);
// 1 — report written, gate failed; 2 — the assembly could not run
// (usage error, an evidence file that exists but is not valid JSON,
// an unwritable output).
//
// Usage, from the repo root:
//   node .github/scripts/perf/report.mjs --benches <benches-results.json> \
//     --fps <fps-results.json> --out-dir <dir> [--gate] \
//     [--run-url <url>] [--ref <name>] [--run-at <iso-8601>]
// Tests: node --test .github/scripts/perf/report.test.mjs
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { describeMachine } from './machine.mjs'
import {
  DIAGNOSTIC_BENCHES,
  InputError,
  ROWS,
  SPEC_REFERENCE_MACHINE,
  formatNs,
  formatValueInUnit,
  nsUnit,
} from './targets.mjs'

/** The verdict of a row the reference machine's manual verdict owns. */
export const MANUAL_VERDICT = 'unconfirmed-manual'
/** The verdicts that do not fail the gate. */
export const GATE_PASS_VERDICTS = new Set(['within-budget', MANUAL_VERDICT])

/**
 * Reads one evidence half. An ABSENT file is honest data (its
 * measurement job died before uploading — the rows read 'unmeasured'
 * with this reason); a file that exists but is not valid JSON is a
 * loud input error (exit 2, the licenses checker's posture: refuse
 * what cannot be judged, never "no evidence, no problem").
 * @returns {{status: 'ok', data: object} | {status: 'half-missing', reason: string}}
 */
export function readEvidenceHalf(path, label) {
  let text
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') {
      return { status: 'half-missing', reason: `the ${label} evidence file is absent (${path})` }
    }
    throw new InputError(`cannot read the ${label} evidence file (${path}): ${error.message}`)
  }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw new InputError(
      `the ${label} evidence file (${path}) is not parsable JSON: ${error.message}`,
    )
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new InputError(`the ${label} evidence file (${path}) is not a JSON object`)
  }
  return { status: 'ok', data: parsed }
}

/**
 * One bench row's evidence + verdict over the extraction's entry.
 * `benches` is the benches-results.json `benches` map (or undefined
 * when the whole half is missing — then every row is unmeasured with
 * the half's reason).
 */
export function benchRowEvidence(row, benches, halfReason) {
  if (halfReason !== undefined) {
    return { verdict: 'unmeasured', reason: halfReason }
  }
  const entry = benches[row.benchId]
  if (entry === undefined) {
    return { verdict: 'unmeasured', reason: `no entry for ${row.benchId} in the extraction` }
  }
  if (entry.status === 'missing') {
    return {
      verdict: 'unmeasured',
      reason: `no estimates.json for ${row.benchId} in this run's criterion output`,
    }
  }
  if (entry.status === 'invalid') {
    return { verdict: 'unmeasured', reason: `${row.benchId}: ${entry.reason}` }
  }
  const { mean } = entry
  const verdict = mean.ciUpperNs <= row.budgetNs ? 'within-budget' : 'over-budget'
  return {
    verdict,
    budgetNs: row.budgetNs,
    meanNs: mean.pointNs,
    ciLowerNs: mean.ciLowerNs,
    ciUpperNs: mean.ciUpperNs,
    medianNs: entry.median.pointNs,
  }
}

/**
 * The e2e row's evidence + verdict. The spec's own asserts ARE the
 * row's gate (>= 50 fps and <= 3000 matrix DOM nodes): exit 0 means
 * both halves held; a nonzero exit is a failed row with the logged
 * rate recorded when the line was printed. A missing report line is
 * unmeasured evidence even when the spec passed — the number is the
 * deliverable, and its absence is a broken extractor, not a pass.
 */
export function e2eRowEvidence(fps, halfReason) {
  if (halfReason !== undefined) {
    return { verdict: 'unmeasured', reason: halfReason }
  }
  const { specExit, status, sample } = fps
  if (status !== 'measured') {
    return {
      verdict: 'unmeasured',
      reason: `the spec ran (exit ${specExit}) but printed no [matrix-scroll-perf] report line`,
    }
  }
  if (specExit !== 0) {
    return {
      verdict: 'failed',
      reason: `the spec failed (exit ${specExit}) — a gate assert did not hold`,
      fps: sample.fps,
      frames: sample.frames,
      windowMs: sample.windowMs,
    }
  }
  return {
    verdict: 'within-budget',
    reason: 'the spec asserted >= 50 fps and <= 3000 matrix DOM nodes (exit 0)',
    fps: sample.fps,
    frames: sample.frames,
    windowMs: sample.windowMs,
  }
}

/**
 * The whole report: every §12.2 row's verdict + evidence, the
 * diagnostic benches, the machine-class facts and the run stamp —
 * the object behind both renderings.
 */
export function assembleReport({ benchesHalf, fpsHalf, run = {} }) {
  const benches = benchesHalf.status === 'ok' ? benchesHalf.data : undefined
  const benchesReason = benchesHalf.status === 'half-missing' ? benchesHalf.reason : undefined
  const fps = fpsHalf.status === 'ok' ? fpsHalf.data : undefined
  const fpsReason = fpsHalf.status === 'half-missing' ? fpsHalf.reason : undefined

  const rows = ROWS.map((row) => {
    const entry = { id: row.id, metric: row.metric, target: row.target, kind: row.kind }
    if (row.kind === 'manual') {
      entry.verdict = MANUAL_VERDICT
      entry.manualPointer = row.manualPointer
    } else if (row.kind === 'bench') {
      entry.benchId = row.benchId
      Object.assign(entry, benchRowEvidence(row, benches?.benches, benchesReason))
    } else {
      Object.assign(entry, e2eRowEvidence(fps, fpsReason))
    }
    if (row.note !== undefined) {
      entry.note = row.note
    }
    return entry
  })

  const diagnostics = DIAGNOSTIC_BENCHES.map((diagnostic) => {
    const entry = { benchId: diagnostic.benchId, label: diagnostic.label }
    if (benches === undefined) {
      entry.status = 'unmeasured'
      entry.reason = benchesReason
      return entry
    }
    const extracted = benches.benches[diagnostic.benchId]
    if (extracted === undefined || extracted.status !== 'measured') {
      entry.status = 'unmeasured'
      entry.reason =
        extracted === undefined
          ? 'no entry in the extraction'
          : (extracted.reason ?? extracted.status)
      return entry
    }
    entry.status = 'measured'
    entry.meanNs = extracted.mean.pointNs
    entry.medianNs = extracted.median.pointNs
    return entry
  })

  const machineClass = {
    referenceMachine: SPEC_REFERENCE_MACHINE,
    isReferenceMachine: false,
    caveat:
      'GitHub-hosted runners are not the §12.2 reference machine: the rows measured here are indicative (runner-class) evidence, and the §15.5 confirmation stays the reference-machine run (cargo bench -p eunomia-load plus docs/manual-smoke.md item 7, per docs/release-checklist.md and D-135).',
  }
  if (benches !== undefined) {
    machineClass.benchesMachine = benches.machine
    machineClass.benchesMachineDescription = describeMachine(benches.machine)
  }
  if (fps !== undefined) {
    machineClass.fpsMachine = fps.machine
    machineClass.fpsMachineDescription = describeMachine(fps.machine)
  }

  // What ACTUALLY ran, derived from measured evidence — never from the
  // mere presence of an evidence file: both producers always write
  // their machine facts, so a half whose run died before measuring
  // (a compile failure, a crashed bench, a spec that never printed)
  // must not be claimed as a run anywhere in the report (the round-2
  // review's P2).
  const ran = {
    benches: Object.values(benches?.benches ?? {}).some((entry) => entry.status === 'measured'),
    fps: fps?.status === 'measured',
  }

  return { run, machineClass, ran, rows, diagnostics }
}

/**
 * A parsed half must hold the shape its producer script writes;
 * anything else is garbage input (exit 2), never a guess. The deeper
 * per-entry shape is the producer's validation (readEstimates,
 * parseFpsLog) — this is the file-level contract, machine facts
 * included: `assembleReport` hands them straight to `describeMachine`,
 * so a half without a well-formed machine block would otherwise die
 * as a raw TypeError outside the InputError posture (the round-2
 * review's P3).
 */
export function validateHalves(benchesHalf, fpsHalf) {
  if (benchesHalf.status === 'ok') {
    const { data } = benchesHalf
    if (typeof data.benches !== 'object' || data.benches === null) {
      throw new InputError('the benches evidence file holds no benches object')
    }
    validateMachineFacts(data.machine, 'benches')
  }
  if (fpsHalf.status === 'ok') {
    const { data } = fpsHalf
    if (!Number.isInteger(data.specExit) || typeof data.status !== 'string') {
      throw new InputError('the fps evidence file holds no integer specExit and string status')
    }
    validateMachineFacts(data.machine, 'fps')
    if (data.status === 'measured') {
      const { sample } = data
      if (
        typeof sample !== 'object' ||
        sample === null ||
        ![sample.frames, sample.travelPx, sample.windowMs, sample.fps].every(Number.isFinite)
      ) {
        throw new InputError('the fps evidence file is measured but holds no finite sample')
      }
    }
  }
}

/** The machine-facts block both producers always write. */
function validateMachineFacts(machine, label) {
  if (typeof machine !== 'object' || machine === null) {
    throw new InputError(`the ${label} evidence file holds no machine facts object`)
  }
  for (const key of ['platform', 'release']) {
    if (typeof machine[key] !== 'string') {
      throw new InputError(`the ${label} evidence file's machine.${key} is not a string`)
    }
  }
  for (const key of ['cpuCount', 'totalMemoryBytes']) {
    if (typeof machine[key] !== 'number' || !Number.isFinite(machine[key])) {
      throw new InputError(`the ${label} evidence file's machine.${key} is not a finite number`)
    }
  }
}

/** The gate verdict: true when every runner-measured row is within
 * budget (the manual rows are the manual verdict's, never the gate's). */
export function gatePasses(report) {
  return report.rows.every((row) => GATE_PASS_VERDICTS.has(row.verdict))
}

/** The markdown rendering — the human summary. */
export function renderMarkdown(report) {
  const { run, machineClass, ran, rows, diagnostics } = report
  const lines = []
  lines.push('# Pre-release §12.2 performance metrics (set L)', '')
  const runBits = []
  if (run.url !== undefined) runBits.push(`run: ${run.url}`)
  if (run.ref !== undefined) runBits.push(`ref: ${run.ref}`)
  if (run.generatedAt !== undefined) runBits.push(`generated: ${run.generatedAt}`)
  if (runBits.length > 0) {
    lines.push(`Manual dispatch of the \`perf\` workflow (${runBits.join(', ')}).`, '')
  } else {
    lines.push('Manual dispatch of the `perf` workflow.', '')
  }
  lines.push(
    'INDICATIVE runner-class evidence, not the §15.5 release gate:',
    ...runnerLines(machineClass, ran),
    "The release gate's confirmation stays the reference-machine run:",
    '`cargo bench -p eunomia-load` plus `docs/manual-smoke.md` item 7, per',
    "`docs/release-checklist.md`'s §12.2 box and D-135's standing reading.",
    '',
    '## The eight §12.2 rows',
    '',
    '| # | Metric | Target | Measured (runner-class) | Verdict |',
    '| --- | --- | --- | --- | --- |',
  )
  rows.forEach((row, index) => {
    // A row carrying a note (the toggle row's p95 reading, the scan
    // row's UI half) is marked: the table alone must not read a
    // partly-confirmed row as fully confirmed (the round-1 review's
    // P3-9).
    const noteMarker = row.note !== undefined ? ' †' : ''
    lines.push(
      `| ${index + 1} | ${row.metric}${noteMarker} | ${row.target} | ${measuredCell(row)} | ${verdictCell(row)} |`,
    )
  })
  lines.push(
    '',
    "† this row's verdict covers part of its target — see Notes.",
    '',
    '## Diagnostic benches (attribution; no §12.2 target)',
    '',
    '| Bench | What it isolates | Measured (mean, CI) |',
    '| --- | --- | --- |',
  )
  diagnostics.forEach((diagnostic) => {
    const measured =
      diagnostic.status === 'measured'
        ? `${formatNs(diagnostic.meanNs)}, median ${formatNs(diagnostic.medianNs)}`
        : `unmeasured (${diagnostic.reason})`
    lines.push(`| ${diagnostic.benchId} | ${diagnostic.label} | ${measured} |`)
  })
  lines.push(
    '',
    '## Notes',
    '',
    "- The bench rows' verdict basis is the whole confidence interval:",
    "  a row is within budget only when the mean's CI upper bound is",
    "  at or under the target (D-135's landing format; a bound exactly",
    '  on the target is inside). On a shared runner a wide CI',
    '  honestly reads unconfirmed — red, not a pass.',
    '- † The assignment-toggle row: criterion reports mean/median with',
    '  confidence intervals, not p95 — the row is measured as the whole',
    '  distribution below the budget; the p95 confirmation stays the',
    '  reference-machine rerun (D-135).',
    '- † The scan row\'s "UI input response no more than 100 ms" half has',
    "  no automated coverage (NFR-015's standing evidence is the S2",
    "  manual walk's responsiveness observation) — not covered by this",
    '  workflow.',
    "- The manual rows (startup, memory) are the reference machine's",
    '  whole-app release-profile verdict: `docs/manual-smoke.md` item 7.',
    '',
    '## What this run proves — and what it cannot',
    '',
    ...closingLines(ran),
    '',
  )
  return lines.join('\n')
}

/**
 * The runner half of the header, DERIVED from what actually measured:
 * only a half that produced a measurement is named as having run (the
 * round-2 review's P2 — the machine facts alone prove nothing: both
 * producers write them even when nothing measured).
 */
function runnerLines(machineClass, ran) {
  const where = []
  if (ran.benches) {
    where.push(
      `the benches on ${machineClass.benchesMachineDescription ?? 'machine facts not captured'}`,
    )
  }
  if (ran.fps) {
    where.push(
      `the fps spec on ${machineClass.fpsMachineDescription ?? 'machine facts not captured'}`,
    )
  }
  if (where.length > 0) {
    return [
      `the measurements ran on GitHub-hosted runners — ${where.join(', and ')} —`,
      `which are NOT the §12.2 reference machine (${machineClass.referenceMachine}).`,
    ]
  }
  return [
    'no measurement half reported in this dispatch, so no runner-class',
    'number below belongs to this run (§12.2 pins its budgets to the',
    `reference machine: ${machineClass.referenceMachine}).`,
  ]
}

/**
 * The closing section, DERIVED from what actually reported — a report
 * assembled from an absent half must not claim that half ran (rule
 * 11; the round-1 review's P3-5, hardened by the round-2 review's P2:
 * "ran" is measured evidence, not an evidence file's existence).
 */
function closingLines(ran) {
  const head = [
    "The measured rows are this runner class's numbers. The reference-",
    "machine confirmation (the checklist's §12.2 box), the two manual",
    "rows and the scan row's UI-response half are outside this",
    "workflow's reach by design.",
  ]
  const ranBits = []
  if (ran.benches) {
    ranBits.push('the benches ran')
  }
  if (ran.fps) {
    ranBits.push('the fps spec ran')
  }
  if (ranBits.length > 0) {
    return [
      ...head,
      `The pipeline itself is proven by this dispatch: ${ranBits.join(' and ')},`,
      "and this artifact records every row's evidence.",
    ]
  }
  return [
    ...head,
    'This dispatch produced NO measurement evidence — no half measured',
    'anything, so every row above is unmeasured or manual: the artifact',
    'records that honestly instead of claiming a run that did not',
    'happen.',
  ]
}

/** The markdown cell for what was measured. */
function measuredCell(row) {
  if (row.kind === 'manual') {
    return '—'
  }
  if (row.kind === 'bench') {
    if (row.verdict === 'unmeasured') {
      return '—'
    }
    // One unit for the mean and both bounds (the mean's): D-135's
    // landing format, "12.19 ms [12.06, 12.35]".
    const unit = nsUnit(row.meanNs)
    return `mean ${formatValueInUnit(row.meanNs, unit)} ${unit}, CI [${formatValueInUnit(
      row.ciLowerNs,
      unit,
    )}, ${formatValueInUnit(row.ciUpperNs, unit)}]`
  }
  if (row.verdict === 'unmeasured') {
    return '—'
  }
  return `${row.fps} fps (frames ${row.frames}, window ${row.windowMs} ms)`
}

/** The markdown cell for the verdict. */
function verdictCell(row) {
  if (row.verdict === MANUAL_VERDICT) {
    return `**unconfirmed — pending the manual verdict** (${row.manualPointer})`
  }
  if (row.verdict === 'within-budget') {
    return row.kind === 'e2e'
      ? 'within budget'
      : 'within budget (CI upper bound at or under the target)'
  }
  if (row.verdict === 'over-budget') {
    // The bound AND the target both stated (the round-2 review's P3):
    // "26.0 ms over the target" reads as a 26 ms excess; the excess
    // against a 20 ms target is what the reader needs named.
    return `**over budget** (CI upper bound ${formatNs(row.ciUpperNs)} exceeds the ${formatNs(
      row.budgetNs,
    )} target)`
  }
  if (row.verdict === 'failed') {
    return `**spec failed** (exit recorded in the JSON; ${row.reason})`
  }
  return `**unmeasured** (${row.reason})`
}

/** The JSON rendering — the machine-readable same rows. */
export function renderJson(report) {
  return JSON.stringify(report, null, 2)
}

function usage() {
  console.error(
    'usage: report.mjs --benches <file> --fps <file> --out-dir <dir> ' +
      '[--gate] [--run-url <url>] [--ref <name>] [--run-at <iso-8601>]',
  )
}

function main(argv) {
  const singleValueFlags = new Set([
    '--benches',
    '--fps',
    '--out-dir',
    '--run-url',
    '--ref',
    '--run-at',
  ])
  const args = {}
  let gate = false
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]
    if (flag === '--gate') {
      gate = true
      continue
    }
    if (!singleValueFlags.has(flag)) {
      usage()
      console.error(`report: unknown argument ${JSON.stringify(flag)}`)
      return 2
    }
    const value = argv[i + 1]
    if (value === undefined) {
      usage()
      console.error(`report: ${flag} needs a value`)
      return 2
    }
    args[flag] = value
    i += 1
  }
  if (
    args['--benches'] === undefined ||
    args['--fps'] === undefined ||
    args['--out-dir'] === undefined
  ) {
    usage()
    return 2
  }
  let report
  try {
    const benchesHalf = readEvidenceHalf(args['--benches'], 'benches')
    const fpsHalf = readEvidenceHalf(args['--fps'], 'fps')
    validateHalves(benchesHalf, fpsHalf)
    report = assembleReport({
      benchesHalf,
      fpsHalf,
      run: { url: args['--run-url'], ref: args['--ref'], generatedAt: args['--run-at'] },
    })
  } catch (error) {
    if (!(error instanceof InputError)) throw error
    console.error(`report: ${error.message}`)
    return 2
  }
  const outDir = args['--out-dir']
  try {
    mkdirSync(outDir, { recursive: true })
    writeFileSync(join(outDir, 'performance-report.json'), `${renderJson(report)}\n`)
    writeFileSync(join(outDir, 'performance-report.md'), renderMarkdown(report))
  } catch (error) {
    console.error(
      `report: cannot write the report into ${JSON.stringify(outDir)}: ${error.message}`,
    )
    return 2
  }
  const failed = report.rows.filter((row) => !GATE_PASS_VERDICTS.has(row.verdict))
  const summary =
    failed.length === 0
      ? 'every runner-measured row is within budget; the manual rows stay unconfirmed-pending-manual-verdict'
      : `${failed.length} row(s) not within budget or unmeasured: ${failed.map((row) => `${row.id} (${row.verdict})`).join(', ')}`
  console.log(`report: written to ${JSON.stringify(outDir)} — ${summary}`)
  if (gate) {
    return gatePasses(report) ? 0 : 1
  }
  return 0
}

const isEntryPoint = (() => {
  try {
    return pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url
  } catch {
    return false
  }
})()

if (isEntryPoint) {
  process.exitCode = main(process.argv.slice(2))
}
