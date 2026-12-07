#!/usr/bin/env node
// The criterion estimates extraction for the pre-release performance
// workflow (T-237, D-527): after `cargo bench -p eunomia-load` runs,
// this reads the five §12.2 budget benches' (and the three
// diagnostics') estimates.json files and writes one structured
// benches-results.json the report job assembles over.
//
// WHY estimates.json, not the console: criterion 0.8.2's own
// machine-readable output — verified in the installed sources —
// writes target/criterion/<group>/<function>/new/estimates.json
// (src/analysis/mod.rs, the estimates_file push under <id>/new; the
// id's directory name is make_filename_safe(group)/
// make_filename_safe(function) per src/report.rs), with `Estimates`
// = {mean, median, median_abs_dev, slope?, std_dev}, each carrying
// {confidence_interval {lower_bound, upper_bound}, point_estimate,
// standard_error} (src/estimate.rs), and WallTime values in
// NANOSECONDS (Measurement::to_f64 = Duration::as_nanos,
// src/measurement.rs). The output directory is target/criterion
// (src/lib.rs: $CRITERION_HOME, then $CARGO_TARGET_DIR/criterion,
// then ./target/criterion). Console parsing would re-guess a format
// this file states exactly.
//
// Exit codes: 0 — the extraction ran and wrote the output (a missing
// or unparsable estimates file is DATA: status 'missing'/'invalid'
// for the report's gate to judge — the workflow's bench step already
// reddens a failed `cargo bench` itself); 2 — the extraction could
// not run (usage error, a criterion dir that is not a directory, an
// unwritable output file).
//
// Usage, from the repo root:
//   node .github/scripts/perf/benches.mjs --criterion-dir target/criterion --out benches-results.json
// Tests: node --test .github/scripts/perf/benches.test.mjs
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'

import { machineFacts } from './machine.mjs'
import { InputError, allBenchIds, rowForBenchId } from './targets.mjs'

/** The estimates file for one bench id under a criterion output dir. */
export function estimatesPath(criterionDir, benchId) {
  return join(criterionDir, ...benchId.split('/'), 'new', 'estimates.json')
}

/**
 * Reads one bench's estimates. The returned status is the honest
 * verdict on the evidence, never a guess:
 * - 'measured' — the file exists, parses, and carries the numbers the
 *   report needs (mean and median with their confidence intervals);
 * - 'missing'  — no estimates file (the bench did not run, or crashed
 *   before writing: `cargo bench` runs the targets in order);
 * - 'invalid'  — the file exists but does not hold the criterion
 *   shape (the reason names what was found).
 */
export function readEstimates(criterionDir, benchId) {
  const path = estimatesPath(criterionDir, benchId)
  if (!existsSync(path)) {
    return { status: 'missing' }
  }
  let parsed
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    return { status: 'invalid', reason: `not parsable JSON: ${error.message}` }
  }
  try {
    return {
      status: 'measured',
      mean: readEstimate(parsed?.mean, 'mean'),
      median: readEstimate(parsed?.median, 'median'),
    }
  } catch (error) {
    if (!(error instanceof InputError)) throw error
    return { status: 'invalid', reason: error.message }
  }
}

/**
 * One criterion `Estimate` in nanoseconds. Throws InputError naming
 * the malformed half (a non-object, a non-finite number, or an
 * inverted confidence interval — anything else must not reach a
 * report as a number).
 */
function readEstimate(estimate, name) {
  if (typeof estimate !== 'object' || estimate === null) {
    throw new InputError(`the ${name} estimate is not an object`)
  }
  const point = estimate.point_estimate
  const lower = estimate.confidence_interval?.lower_bound
  const upper = estimate.confidence_interval?.upper_bound
  for (const [label, value] of [
    ['point_estimate', point],
    ['confidence_interval.lower_bound', lower],
    ['confidence_interval.upper_bound', upper],
  ]) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new InputError(`the ${name} estimate's ${label} is not a finite number`)
    }
  }
  if (lower > upper) {
    throw new InputError(`the ${name} estimate's confidence interval is inverted`)
  }
  return { pointNs: point, ciLowerNs: lower, ciUpperNs: upper }
}

/**
 * The whole extraction over the known bench ids (targets.mjs's
 * table): one entry per id, keyed by the id, carrying the §12.2 row
 * it belongs to (null for diagnostics) and the runner's machine
 * facts. A criterion dir that does not exist at all is honest data —
 * every row reads 'missing' — because a bench run that produced no
 * output is exactly that; the report's gate judges it.
 */
export function extractBenches(criterionDir, facts = machineFacts()) {
  const benches = {}
  for (const benchId of allBenchIds()) {
    const entry = readEstimates(criterionDir, benchId)
    entry.row = rowForBenchId(benchId)?.id ?? null
    benches[benchId] = entry
  }
  return { criterionDir, machine: facts, benches }
}

function usage() {
  console.error('usage: benches.mjs --criterion-dir <dir> --out <file>')
}

function main(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i]
    const value = argv[i + 1]
    if (flag !== '--criterion-dir' && flag !== '--out') {
      usage()
      console.error(`benches: unknown argument ${JSON.stringify(flag)}`)
      return 2
    }
    if (value === undefined) {
      usage()
      console.error(`benches: ${flag} needs a value`)
      return 2
    }
    args[flag] = value
  }
  if (args['--criterion-dir'] === undefined || args['--out'] === undefined) {
    usage()
    return 2
  }
  const criterionDir = args['--criterion-dir']
  if (existsSync(criterionDir) && !statSync(criterionDir).isDirectory()) {
    console.error(`benches: --criterion-dir ${JSON.stringify(criterionDir)} is not a directory`)
    return 2
  }
  const results = extractBenches(criterionDir)
  try {
    writeFileSync(args['--out'], `${JSON.stringify(results, null, 2)}\n`)
  } catch (error) {
    console.error(`benches: cannot write ${args['--out']}: ${error.message}`)
    return 2
  }
  const notMeasured = Object.values(results.benches).filter((entry) => entry.status !== 'measured')
  const total = Object.keys(results.benches).length
  const verdict =
    notMeasured.length === 0
      ? `all ${total} bench ids measured`
      : `${notMeasured.length} of ${total} bench ids not measured (${notMeasured.map((entry) => entry.status).join(', ')})`
  console.log(`benches: ${verdict}; results written to ${args['--out']}`)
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
