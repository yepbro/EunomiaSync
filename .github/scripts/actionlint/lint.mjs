#!/usr/bin/env node
// The lint:workflows entry (T-574, DECISIONS.md D-504): deliver the
// actionlint binary through the checksum pin (ensure.mjs), then run the
// STOCK github-actionlint wrapper with ACTIONLINT_BIN pointing at the
// verified binary — the wrapper's own supported escape hatch, so its
// unverified downloader never runs and node_modules stays untouched
// (D-500's P3-3 honest gap closed). The same code path runs in CI and
// locally — the pin IS the script, not CI wiring, which is what makes the
// checksum pin reproducible in both.
//
// The wrapper's own contract is preserved verbatim: arguments are
// forwarded untouched (a bare invocation lets actionlint auto-discover
// .github/workflows — D-500's reading (iii)), and the exit code is
// forwarded the way the wrapper itself forwards actionlint's: `code ?? 0`,
// a signal death as 128+signum. A pre-set ACTIONLINT_BIN pointing at an
// existing file wins over the pin — the D-500 escape for pre-delivered
// binaries (an airgapped machine, a custom build); that binary is trusted
// as delivered, which is the escape's point.
//
// Exit codes: 0 — actionlint found no problems; 2 — a delivery refusal;
// any other nonzero code is actionlint's own, forwarded verbatim (its
// 1 = problems, 2 = bad option — at this seam indistinguishable from a
// delivery refusal, the stderr message names which — and 3 = fatal).
// Every code but 0 reddens CI.
//
// Invoked by package.json's lint:workflows. The delivery half is
// unit-tested in ensure.test.mjs; this glue is proven by the real green
// run and the workflow-lint mutation receipts (D-504).
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  InputError,
  VerificationError,
  defaultCacheDir,
  ensureBinary,
  parseChecksums,
  resolvePinnedVersion,
} from './ensure.mjs'

const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url))
const CHECKSUMS_PATH = fileURLToPath(new URL('./checksums.txt', import.meta.url))

/**
 * The wrapper's JS entry, resolved through its own package.json `bin` so
 * the spawn survives a layout change inside the package. Spawning
 * `process.execPath` with the JS file (not the .bin shim) keeps the same
 * command working on every platform.
 */
function resolveWrapperEntry(repoRoot) {
  let packageDir
  try {
    packageDir = realpathSync(join(repoRoot, 'node_modules', 'github-actionlint'))
  } catch {
    throw new InputError(
      `${join(repoRoot, 'node_modules', 'github-actionlint')} is not installed — run pnpm install`,
    )
  }
  const pkg = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'))
  const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.['github-actionlint']
  if (typeof bin !== 'string') {
    throw new InputError('the github-actionlint package declares no "github-actionlint" bin entry')
  }
  return join(packageDir, bin)
}

async function main() {
  // The D-500 escape: a pre-delivered ACTIONLINT_BIN that exists wins,
  // exactly how the wrapper's own getBinaryPath treats it.
  let binaryPath = process.env.ACTIONLINT_BIN
  if (typeof binaryPath !== 'string' || !existsSync(binaryPath)) {
    const checksums = parseChecksums(readFileSync(CHECKSUMS_PATH, 'utf8'))
    const version = resolvePinnedVersion(join(REPO_ROOT, 'package.json'))
    const delivered = await ensureBinary({ version, cacheDir: defaultCacheDir(), checksums })
    binaryPath = delivered.binaryPath
  }
  const wrapper = resolveWrapperEntry(REPO_ROOT)
  const child = spawn(process.execPath, [wrapper, ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: { ...process.env, ACTIONLINT_BIN: binaryPath },
  })
  child.on('error', (error) => {
    console.error(`actionlint: cannot run the wrapper: ${error.message}`)
    process.exit(1)
  })
  // The forwarding the wrapper itself applies to actionlint (its
  // dist/bin/actionlint.js): the exit code verbatim, a signal as 128+signum.
  child.on('exit', (code, signal) => {
    if (signal) {
      const sigNum = os.constants.signals[signal]
      process.exit(sigNum !== undefined ? 128 + sigNum : 1)
    }
    process.exit(code ?? 0)
  })
}

main().catch((error) => {
  if (error instanceof VerificationError) process.exitCode = 1
  else if (error instanceof InputError) process.exitCode = 2
  else process.exitCode = 1
  console.error(`actionlint: ${error.message}`)
})
