#!/usr/bin/env node
// Checksum-pinned delivery of the actionlint binary — the T-574 closing of
// D-500's honest gap: the github-actionlint wrapper downloads the official
// rhysd/actionlint release archive WITHOUT verifying its sha256 (TLS plus
// GitHub's immutable assets was the entire integrity story; upstream
// publishes a checksums file the wrapper never fetches). This module owns
// DELIVERY only: it downloads the release archive for the wrapper's
// exactly-pinned version, verifies the archive's sha256 against
// checksums.txt next to this file — a byte-identical copy of the upstream
// release asset actionlint_1.7.12_checksums.txt, so `diff` against the
// release URL audits the pin — then extracts and installs the binary under
// the cache dir. lint.mjs runs the STOCK wrapper with ACTIONLINT_BIN
// pointing at the verified binary — the wrapper's own supported escape
// hatch (its dist/lib/download.js returns ACTIONLINT_BIN verbatim when the
// file exists), so the wrapper's unverified downloader never runs: the
// wrapper is not forked and node_modules stays untouched (DECISIONS.md
// D-504).
//
// The pin is verified on EVERY run and the binary re-extracted from the
// just-verified archive, so the executed bytes always derive from an
// archive whose sha256 matched the repo pin — nothing rides a
// first-download-only check, and a tampered cache or archive cannot slip
// through. A download is verified BEFORE it enters the cache (a bad body
// refuses and leaves nothing behind — the next run downloads afresh);
// a cached archive that no longer matches fails loudly, naming the path
// to remove, and never self-heals silently. The archive is only extracted
// after its hash matched, which is also the extractor's trust boundary (a
// verified upstream release). Extraction is the system tar: upstream ships
// .tar.gz on linux/darwin and .zip on windows, the binary at the archive
// root (layout verified from the v1.7.12 assets for both formats). The
// checksums.txt shape stays `sha256sum -c`-compatible for a hand audit of
// any copy.
//
// Platform coverage is deliberately narrower than the wrapper's map: the
// platforms this repo's CI (ubuntu-latest) and dev machines run — linux,
// darwin, win32 on x64/arm64. The rest (freebsd, 386, 32-bit arm — whose
// upstream asset is actually named armv6) is a named refusal, never a
// silent fallback to the unverified path.
//
// Exit codes: 0 — the binary is ready (its path is printed on stdout); 1 —
// the archive's sha256 does not match the pin, or an unexpected failure;
// 2 — a refusal (an unparseable checksums file, an unpinned version, an
// unsupported platform, a failed download or extraction). A delivery that
// cannot prove its binary never passes.
//
// Usage, from the repo root: node .github/scripts/actionlint/ensure.mjs
// Tests: node --test .github/scripts/actionlint/ensure.test.mjs
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const DOWNLOAD_TIMEOUT_MS = 120_000
const ARCH_MAP = { x64: 'amd64', arm64: 'arm64' }
const OS_MAP = { linux: 'linux', darwin: 'darwin', win32: 'windows' }
// `tar -xzf` unpacks the .tar.gz assets (GNU tar on linux, bsdtar on
// darwin); `tar -xf` lets bsdtar auto-detect the windows .zip format.
const EXTRACT_FLAGS = { 'tar.gz': ['-xzf'], zip: ['-xf'] }

/** A refusal: input this script cannot judge — exit 2, never a silent pass. */
export class InputError extends Error {}
/** The delivered archive does not match the pinned sha256 — exit 1. */
export class VerificationError extends Error {}

const CHECKSUMS_PATH = fileURLToPath(new URL('./checksums.txt', import.meta.url))
const PACKAGE_JSON_PATH = fileURLToPath(new URL('../../../package.json', import.meta.url))

/** The upstream sha256sum format: `<64 lowercase hex>  <asset name>`. */
export function parseChecksums(text) {
  const entries = new Map()
  const lines = text.split('\n')
  for (let index = 0; index < lines.length; index += 1) {
    // A CRLF variant of the file must not turn the pin unusable — the
    // tolerance covers a hand-edited Windows copy (.gitattributes keeps
    // checkouts byte-stable with -text); an embedded \r stays a refusal.
    const raw = lines[index]
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    if (line === '') continue
    const match = /^([0-9a-f]{64}) {2}(\S+)$/.exec(line)
    if (match === null) {
      throw new InputError(
        `line ${index + 1} is not a "<sha256>  <asset>" entry: ${JSON.stringify(line)}`,
      )
    }
    if (entries.has(match[2])) {
      throw new InputError(`line ${index + 1}: a second checksum for ${match[2]}`)
    }
    entries.set(match[2], match[1])
  }
  if (entries.size === 0) throw new InputError('the checksums file has no entries')
  return entries
}

/**
 * The release asset for a platform, mirroring the wrapper's own naming
 * (its dist/lib/platform.js): `actionlint_<version>_<os>_<arch>.<ext>`
 * under https://github.com/rhysd/actionlint/releases/download/. Returns
 * null outside the supported matrix.
 */
export function platformAsset(version, platform, arch) {
  const os = OS_MAP[platform]
  const cpu = ARCH_MAP[arch]
  if (os === undefined || cpu === undefined) return null
  const ext = platform === 'win32' ? 'zip' : 'tar.gz'
  const assetName = `actionlint_${version}_${os}_${cpu}.${ext}`
  return {
    assetName,
    ext,
    url: `https://github.com/rhysd/actionlint/releases/download/v${version}/${assetName}`,
  }
}

/**
 * The version to deliver: package.json's devDependencies pin of the
 * wrapper — the SAME pin that fixes the npm side fixes the binary side.
 * Only an exact `x.y.z` passes: with a range, "which archive is pinned?"
 * has no answer.
 */
export function resolvePinnedVersion(packageJsonPath) {
  let pkg
  try {
    pkg = JSON.parse(readFileSync(packageJsonPath, 'utf8'))
  } catch (error) {
    throw new InputError(`cannot read ${packageJsonPath}: ${error.message}`)
  }
  const pin = pkg?.devDependencies?.['github-actionlint']
  if (typeof pin !== 'string') {
    throw new InputError(`no devDependencies["github-actionlint"] in ${packageJsonPath}`)
  }
  if (!/^\d+\.\d+\.\d+$/.test(pin)) {
    throw new InputError(
      `devDependencies["github-actionlint"] must stay an exact pin, found ${JSON.stringify(pin)}`,
    )
  }
  return pin
}

function sha256Of(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

async function downloadInto(asset, destPath, fetchImpl) {
  try {
    const response = await fetchImpl(asset.url, {
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    })
    if (!response.ok) {
      throw new InputError(`download of ${asset.url} failed: HTTP ${response.status}`)
    }
    writeFileSync(destPath, Buffer.from(await response.arrayBuffer()))
  } catch (error) {
    if (error instanceof InputError) throw error
    throw new InputError(`download of ${asset.url} failed: ${error.message}`)
  }
}

/**
 * Deliver the pinned binary and return { assetName, binaryPath, version }.
 * The archive is downloaded only when absent, but VERIFIED and re-extracted
 * on every call; the binary is installed by an atomic same-filesystem
 * rename, so a concurrent run can only ever install the same verified
 * content.
 */
export async function ensureBinary({
  version,
  platform = process.platform,
  arch = process.arch,
  cacheDir,
  checksums,
  fetchImpl = fetch,
}) {
  const asset = platformAsset(version, platform, arch)
  if (asset === null) {
    throw new InputError(
      `platform ${platform}/${arch} is outside the pinned delivery ` +
        '(supported: linux, darwin, win32 on x64/arm64)',
    )
  }
  const pinned = checksums.get(asset.assetName)
  if (pinned === undefined) {
    throw new InputError(
      `no pinned sha256 for ${asset.assetName} — replace checksums.txt with the ` +
        `v${version} release file (a byte-identical copy of the upstream checksums asset)`,
    )
  }
  mkdirSync(cacheDir, { recursive: true })
  const archivePath = join(cacheDir, asset.assetName)
  if (!existsSync(archivePath)) {
    const tmpDir = mkdtempSync(join(cacheDir, '.tmp-'))
    try {
      const tmpArchive = join(tmpDir, 'archive')
      await downloadInto(asset, tmpArchive, fetchImpl)
      // The delivered bytes are checked BEFORE they enter the cache: a bad
      // download (HTTP 200 with an HTML error body, a proxy hiccup) must
      // refuse without leaving a permanently-mismatching archive behind —
      // the next run downloads afresh instead of failing forever.
      const delivered = sha256Of(readFileSync(tmpArchive))
      if (delivered !== pinned) {
        throw new VerificationError(
          `sha256 mismatch for ${asset.assetName}: pinned ${pinned}, got ${delivered}`,
        )
      }
      renameSync(tmpArchive, archivePath)
    } finally {
      rmSync(tmpDir, { recursive: true, force: true })
    }
  }
  // The cached archive is re-checked on EVERY run: a tampered cache fails
  // loudly, naming the path to remove — it never self-heals silently.
  const actual = sha256Of(readFileSync(archivePath))
  if (actual !== pinned) {
    throw new VerificationError(
      `sha256 mismatch for ${asset.assetName} (cached at ${archivePath}): pinned ${pinned}, got ${actual}`,
    )
  }
  const stage = mkdtempSync(join(cacheDir, '.tmp-'))
  try {
    const result = spawnSync('tar', [...EXTRACT_FLAGS[asset.ext], archivePath, '-C', stage], {
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    if (result.error !== undefined || result.status !== 0) {
      const why = result.error !== undefined ? result.error.message : `tar exit ${result.status}`
      const stderr = result.stderr === null ? '' : result.stderr.toString().trim()
      throw new InputError(
        `extraction of ${asset.assetName} failed (${why})${stderr ? `: ${stderr}` : ''}`,
      )
    }
    const binaryName = platform === 'win32' ? 'actionlint.exe' : 'actionlint'
    const stagedBinary = join(stage, binaryName)
    if (!existsSync(stagedBinary)) {
      throw new InputError(
        `${asset.assetName} carries no ${binaryName} at the archive root — upstream layout changed`,
      )
    }
    chmodSync(stagedBinary, 0o755)
    const versionDir = join(cacheDir, version)
    mkdirSync(versionDir, { recursive: true })
    const binaryPath = join(versionDir, binaryName)
    renameSync(stagedBinary, binaryPath)
    return { assetName: asset.assetName, binaryPath, version }
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

/** The delivery cache — on disk per the house rules, shared across worktrees. */
export function defaultCacheDir() {
  const home = process.env.HOME ?? process.env.USERPROFILE ?? process.cwd()
  const cacheRoot = process.env.XDG_CACHE_HOME ?? join(home, '.cache')
  return join(cacheRoot, 'eunomia-sync', 'actionlint')
}

async function main() {
  const checksums = parseChecksums(readFileSync(CHECKSUMS_PATH, 'utf8'))
  const version = resolvePinnedVersion(PACKAGE_JSON_PATH)
  const { binaryPath } = await ensureBinary({
    version,
    cacheDir: defaultCacheDir(),
    checksums,
  })
  console.log(binaryPath)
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
  main().then(
    (code) => {
      process.exitCode = code
    },
    (error) => {
      if (error instanceof VerificationError) process.exitCode = 1
      else if (error instanceof InputError) process.exitCode = 2
      else process.exitCode = 1
      console.error(`actionlint: ${error.message}`)
    },
  )
}
