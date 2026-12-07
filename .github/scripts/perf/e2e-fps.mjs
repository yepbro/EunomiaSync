#!/usr/bin/env node
// The fps evidence extraction for the pre-release performance workflow
// (T-237, D-527): after the workflow's e2e job runs
// e2e/matrix-scroll-perf.spec.ts (the §12.2 matrix row's own gate,
// T-223 — it hard-asserts >= 50 fps and <= 3000 matrix DOM nodes on
// the served set-L world), this parses the run's console log for the
// measurement report line the spec itself prints and writes one
// structured fps-results.json.
//
// The line's template is the spec file's own console.log
// (e2e/matrix-scroll-perf.spec.ts, the `[matrix-scroll-perf]
// scroll-progress ...` template): pinned here by tests against that
// literal — if the spec's line ever changes shape, this parser reads
// 'missing' and the report's gate reddens (the honest outcome: the
// evidence extractor no longer knows the evidence), rather than
// silently reporting nothing.
//
// The spec's exit code travels with the sample: the row's verdict is
// the spec's own gate (its asserts), and the fps number is the
// recorded evidence — a spec that failed with a logged rate below
// 50 fps reports both facts.
//
// Exit codes: 0 — the log was read and the output written (a log
// without the line is DATA: status 'missing' for the report's gate to
// judge); 2 — the extraction could not run (usage error, unreadable
// log file, unwritable output).
//
// Usage, from the repo root:
//   node .github/scripts/perf/e2e-fps.mjs <playwright-log> --exit <code> --out fps-results.json
// Tests: node --test .github/scripts/perf/e2e-fps.test.mjs
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

import { machineFacts } from './machine.mjs'

/** The spec file's report-line template, as a regular expression (the
 * groups: frames, travel px, window ms, rate fps). */
export const FPS_LINE_PATTERN =
  /\[matrix-scroll-perf\] scroll-progress frames: (\d+), travel: (\d+) px, window: (\d+) ms, rate: (\d+(?:\.\d+)?) fps/

// The escape sequence is built from String.fromCharCode(27) rather
// than a literal \x1b in the regex source — ESLint's no-control-regex
// rightly flags the literal form; the behavior is identical.
const ANSI_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, 'g')

/** ANSI color/escape sequences (a TTY reporter colors its output; the
 * numbers must survive that). */
export function stripAnsi(text) {
  return text.replace(ANSI_PATTERN, '')
}

/**
 * One matching line's numbers, or null when the line does not match
 * (any prefix the reporter adds is fine — the match is on the
 * substring).
 */
export function parseFpsLine(line) {
  const match = FPS_LINE_PATTERN.exec(stripAnsi(line))
  if (match === null) return null
  return {
    frames: Number(match[1]),
    travelPx: Number(match[2]),
    windowMs: Number(match[3]),
    fps: Number(match[4]),
  }
}

/**
 * The whole log: the LAST matching line wins (a log holding more than
 * one — a retry in the same stream — reports the most recent run),
 * and the match count is recorded so the report can state it.
 * @returns {{status: 'measured', matches: number, sample: object} |
 *   {status: 'missing', matches: 0}} never a guess.
 */
export function parseFpsLog(text) {
  let sample = null
  let matches = 0
  for (const line of text.split(/\r?\n/)) {
    const parsed = parseFpsLine(line)
    if (parsed !== null) {
      matches += 1
      sample = parsed
    }
  }
  if (sample === null) {
    return { status: 'missing', matches: 0 }
  }
  return { status: 'measured', matches, sample }
}

/** The results document the report job consumes. */
export function buildFpsResults(logText, specExit, facts = machineFacts()) {
  return {
    spec: 'e2e/matrix-scroll-perf.spec.ts',
    specExit,
    machine: facts,
    ...parseFpsLog(logText),
  }
}

function usage() {
  console.error('usage: e2e-fps.mjs <playwright-log> --exit <code> --out <file>')
}

function main(argv) {
  const [logPath, ...rest] = argv
  const args = {}
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i]
    const value = rest[i + 1]
    if (flag !== '--exit' && flag !== '--out') {
      usage()
      console.error(`e2e-fps: unknown argument ${JSON.stringify(flag)}`)
      return 2
    }
    if (value === undefined) {
      usage()
      console.error(`e2e-fps: ${flag} needs a value`)
      return 2
    }
    args[flag] = value
  }
  if (logPath === undefined || args['--exit'] === undefined || args['--out'] === undefined) {
    usage()
    return 2
  }
  const specExit = Number(args['--exit'])
  if (!Number.isInteger(specExit)) {
    usage()
    console.error(`e2e-fps: --exit must be an integer, got ${JSON.stringify(args['--exit'])}`)
    return 2
  }
  let logText
  try {
    logText = readFileSync(logPath, 'utf8')
  } catch (error) {
    console.error(`e2e-fps: cannot read the log ${JSON.stringify(logPath)}: ${error.message}`)
    return 2
  }
  const results = buildFpsResults(logText, specExit)
  try {
    writeFileSync(args['--out'], `${JSON.stringify(results, null, 2)}\n`)
  } catch (error) {
    console.error(`e2e-fps: cannot write ${args['--out']}: ${error.message}`)
    return 2
  }
  const summary =
    results.status === 'measured'
      ? `rate: ${results.sample.fps} fps (frames ${results.sample.frames}, window ${results.sample.windowMs} ms, ${results.matches} matching line(s))`
      : 'the [matrix-scroll-perf] report line was not found in the log'
  console.log(`e2e-fps: ${summary}; results written to ${args['--out']}`)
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
