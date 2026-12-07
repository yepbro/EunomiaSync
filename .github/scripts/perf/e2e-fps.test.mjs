// Unit tests for the fps evidence extraction (e2e-fps.mjs) — the
// pre-release performance workflow's second evidence half (T-237,
// D-527). Zero dependencies on purpose: `node --test` runs them, in
// CI (lint job) and in the workflow's report job.
//
// The oracles are external facts, not mirrors of the code:
// - e2e/matrix-scroll-perf.spec.ts itself (the REAL file is read): the
//   report line's static fragments — the prefix, the field labels, the
//   units — must all appear in the spec's own console.log template. If
//   the spec's line changes shape, the extractor goes blind and these
//   tests redden HERE instead of a dispatch reporting 'missing'.
// - The line's number shapes come from the spec's own formatting
//   (frames as an integer, travel/window as toFixed(0), rate as
//   toFixed(1) — always one decimal).
// - Playwright's list-reporter log shape (a console.log line lands on
//   its own line, possibly ANSI-colored on a TTY) is exercised with a
//   realistic log fixture.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  FPS_LINE_PATTERN,
  buildFpsResults,
  parseFpsLine,
  parseFpsLog,
  stripAnsi,
} from './e2e-fps.mjs'

const script = fileURLToPath(new URL('./e2e-fps.mjs', import.meta.url))

// The spec file's own console.log template — the line oracle. The
// fragments below are the static parts of that template literal; the
// dynamic parts are the four numbers.
const specSource = readFileSync(
  fileURLToPath(new URL('../../../e2e/matrix-scroll-perf.spec.ts', import.meta.url)),
  'utf8',
)

// One realistic measured line, in the spec's exact format (the fps
// always carries toFixed(1)'s one decimal).
const REAL_LINE =
  '[matrix-scroll-perf] scroll-progress frames: 904, travel: 1800 px, window: 14364 ms, rate: 62.9 fps'

// A realistic list-reporter log around the line.
const REAL_LOG = [
  '',
  'Running 1 test using 1 worker',
  '',
  '  ✓  1 [e2e/matrix-scroll-perf.spec.ts:171] > chromium > matrix scrolling on set L holds the §12.2 targets: >= 50 fps and <= 3000 matrix DOM nodes (31.2s)',
  REAL_LINE,
  '',
  '  1 passed (45.3s)',
  '',
].join('\n')

// A log from a failing run: the spec's asserts fired, no reporter
// decorations around the line.
const FAILED_LOG = [
  'Running 1 test using 1 worker',
  '',
  '  ✘  1 [e2e/matrix-scroll-perf.spec.ts:171] > chromium > matrix scrolling on set L holds the §12.2 targets (31.2s)',
  '  1 failed (45.3s)',
  '    1) [chromium] > matrix scrolling on set L holds the §12.2 targets',
  '       Error: expect(received).toBeGreaterThanOrEqual(expected)',
  '',
].join('\n')

test('the spec file still prints the line this parser reads', () => {
  // The coupling pin: every static fragment of the template must be
  // present in the real spec's console.log (the template is split
  // across concatenated string literals, so each fragment is one
  // literal's static text). A spec edit that renames the tag or a
  // field reddens here — the extractor must not silently go blind.
  for (const fragment of [
    '[matrix-scroll-perf] scroll-progress frames: ',
    'travel: ',
    ' px, window: ',
    ' ms, ',
    'rate: ',
    ' fps',
  ]) {
    assert.ok(
      specSource.includes(fragment),
      `the spec's console.log still prints ${JSON.stringify(fragment)}`,
    )
  }
  // And the parser's pattern agrees with the full real-line shape.
  assert.ok(FPS_LINE_PATTERN.test(REAL_LINE))
})

test('parseFpsLine: the four numbers, or null', () => {
  assert.deepEqual(parseFpsLine(REAL_LINE), {
    frames: 904,
    travelPx: 1800,
    windowMs: 14364,
    fps: 62.9,
  })
  // A one-decimal rate (toFixed(1)) and an integer-valued rate both
  // parse; a reporter prefix is tolerated (the match is on the
  // substring).
  assert.equal(parseFpsLine(`  ${REAL_LINE}`).fps, 62.9)
  assert.equal(
    parseFpsLine(
      '[matrix-scroll-perf] scroll-progress frames: 1, travel: 2 px, window: 3 ms, rate: 60.0 fps',
    ).fps,
    60,
  )
  for (const bad of [
    '',
    'rate: 62.9 fps',
    '[matrix-scroll-perf] scroll-progress frames: 904, travel: 1800 px',
    '[matrix-scroll-perf] frames: 904, travel: 1800 px, window: 14364 ms, rate: 62.9 fps',
    'scroll-progress frames: 904, travel: 1800 px, window: 14364 ms, rate: 62.9 fps',
  ]) {
    assert.equal(parseFpsLine(bad), null, JSON.stringify(bad))
  }
})

test('stripAnsi: colors survive the parse', () => {
  const colored = `\x1b[32m${REAL_LINE}\x1b[0m`
  assert.equal(stripAnsi(colored), REAL_LINE)
  assert.equal(parseFpsLine(colored).fps, 62.9)
})

test('parseFpsLog: one line, no line, empty, and the last line wins', () => {
  assert.deepEqual(parseFpsLog(REAL_LOG), {
    status: 'measured',
    matches: 1,
    sample: { frames: 904, travelPx: 1800, windowMs: 14364, fps: 62.9 },
  })
  const missing = parseFpsLog(FAILED_LOG)
  assert.deepEqual(missing, { status: 'missing', matches: 0 })
  assert.deepEqual(parseFpsLog(''), { status: 'missing', matches: 0 })
  assert.deepEqual(parseFpsLog('\n\n'), { status: 'missing', matches: 0 })
  // Two lines in one stream (a retry): the most recent run is the
  // sample, and the match count says two.
  const retried = [REAL_LOG, REAL_LOG.replace('62.9', '48.8')].join('\n')
  const parsed = parseFpsLog(retried)
  assert.equal(parsed.status, 'measured')
  assert.equal(parsed.matches, 2)
  assert.equal(parsed.sample.fps, 48.8)
})

test('parseFpsLog: a multi-megabyte log stays linear and prompt (rule 6)', () => {
  // A realistic worst case: a full Playwright run's log is megabytes
  // of non-matching reporter output around the one measured line. A
  // very long single line (a stack trace, an inlined source) rides
  // along — the parse must not blow up or go quiet on it.
  const noise = '  at some.deeply.nested.call.site (webpack:///src/…:9999:99)\n'
  const big = `${noise.repeat(50_000)}${REAL_LINE}\n${'x'.repeat(2_000_000)}\n${noise.repeat(50_000)}`
  const parsed = parseFpsLog(big)
  assert.equal(parsed.status, 'measured')
  assert.equal(parsed.matches, 1)
  assert.equal(parsed.sample.fps, 62.9)
  const bigMissing = noise.repeat(100_000)
  assert.deepEqual(parseFpsLog(bigMissing), { status: 'missing', matches: 0 })
})

test('buildFpsResults: the document the report job consumes', () => {
  const facts = { platform: 'linux', release: '6.8', cpuCount: 4, totalMemoryBytes: 16 }
  const results = buildFpsResults(REAL_LOG, 0, facts)
  assert.deepEqual(results, {
    spec: 'e2e/matrix-scroll-perf.spec.ts',
    specExit: 0,
    machine: facts,
    status: 'measured',
    matches: 1,
    sample: { frames: 904, travelPx: 1800, windowMs: 14364, fps: 62.9 },
  })
  const failed = buildFpsResults(FAILED_LOG, 1, facts)
  assert.equal(failed.status, 'missing')
  assert.equal(failed.specExit, 1)
})

test('CLI: writes the results file, exit 0; bad inputs exit 2', () => {
  const root = mkdtempSync(join(tmpdir(), 'perf-fps-'))
  try {
    const logPath = join(root, 'e2e-console.log')
    const out = join(root, 'fps-results.json')
    writeFileSync(logPath, REAL_LOG)
    const ok = spawnSync(process.execPath, [script, logPath, '--exit', '0', '--out', out], {
      encoding: 'utf8',
    })
    assert.equal(ok.error, undefined, String(ok.error))
    assert.equal(ok.status, 0, ok.stderr)
    assert.match(ok.stdout, /rate: 62\.9 fps/)
    const parsed = JSON.parse(readFileSync(out, 'utf8'))
    assert.equal(parsed.specExit, 0)
    assert.equal(parsed.sample.fps, 62.9)

    // A log without the line is data (exit 0), stated in the summary.
    const emptyLog = join(root, 'empty.log')
    writeFileSync(emptyLog, FAILED_LOG)
    const noLine = spawnSync(process.execPath, [script, emptyLog, '--exit', '1', '--out', out], {
      encoding: 'utf8',
    })
    assert.equal(noLine.status, 0, noLine.stderr)
    assert.match(noLine.stdout, /not found/)

    // A missing log file is an input error.
    const noLog = spawnSync(
      process.execPath,
      [script, join(root, 'no-such.log'), '--exit', '0', '--out', out],
      { encoding: 'utf8' },
    )
    assert.equal(noLog.status, 2)
    assert.match(noLog.stderr, /cannot read the log/)

    // An unwritable output (a regular file where the parent directory
    // should be): exit 2, never a silent no-write (symmetric with the
    // benches CLI's arm — the round-2 review's P3).
    const notADir = join(root, 'a-file')
    writeFileSync(notADir, 'x')
    const badOut = spawnSync(
      process.execPath,
      [script, logPath, '--exit', '0', '--out', join(notADir, 'sub', 'fps-results.json')],
      { encoding: 'utf8' },
    )
    assert.equal(badOut.status, 2)
    assert.match(badOut.stderr, /cannot write/)

    // A non-integer --exit is a usage error.
    const badExit = spawnSync(process.execPath, [script, logPath, '--exit', 'x', '--out', out], {
      encoding: 'utf8',
    })
    assert.equal(badExit.status, 2)

    // Missing flags.
    const usage = spawnSync(process.execPath, [script, logPath], { encoding: 'utf8' })
    assert.equal(usage.status, 2)
    assert.match(usage.stderr, /usage/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
