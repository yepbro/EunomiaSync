// Unit tests for the checksum-pinned actionlint delivery (T-574,
// DECISIONS.md D-504). Zero dependencies on purpose — the delivery has
// none either: `node --test` runs them, in CI (lint job) and locally.
// The fixtures are hand-built release archives in the upstream layout
// (the binary at the archive root beside LICENSE.txt, its mode 0644 so
// the install's chmod is observable); the oracles are the fixture bytes
// and hashes computed HERE — never the delivery's own logic. No test
// touches the network: an absent archive is exercised through an
// injected fetch, and a fetch that runs is a failure. The suite is
// proven on POSIX (CI's ubuntu leg, the linux dev machines); the win32
// leg is unexercised — its exec-bit oracle is gated off (a win32 mode
// carries no x bit) and .gitattributes keeps checksums.txt byte-stable
// under an autocrlf checkout.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  InputError,
  VerificationError,
  ensureBinary,
  parseChecksums,
  platformAsset,
  resolvePinnedVersion,
} from './ensure.mjs'

const REAL_CHECKSUMS_BYTES = readFileSync(new URL('./checksums.txt', import.meta.url))
const realEntries = parseChecksums(REAL_CHECKSUMS_BYTES.toString('utf8'))
// The sha256 of the upstream actionlint_1.7.12_checksums.txt as downloaded
// from the release page over TLS (verified with sha256sum at pinning
// time). It pins the byte-verbatim claim: any drift in the copy — a
// reordered, rewrapped or re-generated file — reddens here.
const UPSTREAM_CHECKSUMS_SHA256 = '433028cf0ba3c42163ea1a668dedce30fcdbe84fe912b1a5e288c006eab8a4f5'
// The linux/amd64 entry as published upstream (independently checked
// against the downloaded archive at pinning time).
const LINUX_AMD64_SHA256 = '8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8'

function sha256Of(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function tmp() {
  return mkdtempSync(join(tmpdir(), 'eunomia-actionlint-'))
}

function makeArchive(sourceDir, archivePath, members) {
  const tar = spawnSync('tar', ['-czf', archivePath, '-C', sourceDir, ...members])
  assert.equal(tar.status, 0, `fixture tar failed: ${tar.stderr?.toString()}`)
}

/**
 * A fixture cache: <root>/source holds a fake release tree (the binary
 * non-executable, so the install's chmod is observable), <root>/cache
 * holds its tar.gz archive under the real asset name, plus the matching
 * checksums Map.
 */
function makeCacheWithArchive(members = ['actionlint', 'LICENSE.txt']) {
  const root = tmp()
  const sourceDir = join(root, 'source')
  mkdirSync(sourceDir)
  const binary = join(sourceDir, 'actionlint')
  writeFileSync(binary, '#!/bin/sh\necho fake-upstream-actionlint\n')
  writeFileSync(join(sourceDir, 'LICENSE.txt'), 'fake upstream license\n')
  const cacheDir = join(root, 'cache')
  mkdirSync(cacheDir)
  const assetName = 'actionlint_1.0.0_linux_amd64.tar.gz'
  const archivePath = join(cacheDir, assetName)
  makeArchive(sourceDir, archivePath, members)
  return {
    root,
    cacheDir,
    assetName,
    archivePath,
    binaryContent: readFileSync(binary),
    checksums: parseChecksums(`${sha256Of(readFileSync(archivePath))}  ${assetName}\n`),
  }
}

const mustNotFetch = async (url) => {
  throw new Error(`no network in unit tests, but ${url} was requested`)
}

test('parseChecksums: the pinned file is the byte-identical upstream copy', () => {
  assert.equal(sha256Of(REAL_CHECKSUMS_BYTES), UPSTREAM_CHECKSUMS_SHA256)
  assert.equal(realEntries.size, 11)
  assert.equal(realEntries.get('actionlint_1.7.12_linux_amd64.tar.gz'), LINUX_AMD64_SHA256)
})

test('parseChecksums: the upstream line shape; malformed lines, duplicates and emptiness are refused', () => {
  const hash = 'a'.repeat(64)
  const entries = parseChecksums(`${hash}  actionlint_1.0.0_linux_amd64.tar.gz\n\n`)
  assert.deepEqual([...entries], [['actionlint_1.0.0_linux_amd64.tar.gz', hash]])
  // A CRLF variant of the file still parses (a hand-edited copy;
  // .gitattributes keeps checkouts byte-stable).
  assert.equal(parseChecksums(`${hash}  asset.tar.gz\r\n`).get('asset.tar.gz'), hash)
  for (const bad of [
    `${hash}  once.tar.gz\n${hash}  once.tar.gz\n`,
    `${'b'.repeat(64)}  asset.tar.gz\n${'c'.repeat(64)}  asset.tar.gz\n`,
    `${hash}actionlint_1.0.0_linux_amd64.tar.gz\n`,
    `HASH  actionlint_1.0.0_linux_amd64.tar.gz\n`,
    `${hash}  two words.tar.gz\n`,
    '\n\n\n',
    '',
  ]) {
    assert.throws(() => parseChecksums(bad), InputError, JSON.stringify(bad))
  }
})

test('resolvePinnedVersion: an exact pin passes; ranges, absences and unreadable files are refused', () => {
  const dir = tmp()
  try {
    const pkgPath = join(dir, 'package.json')
    writeFileSync(pkgPath, JSON.stringify({ devDependencies: { 'github-actionlint': '1.7.12' } }))
    assert.equal(resolvePinnedVersion(pkgPath), '1.7.12')
    for (const bad of ['^1.7.12', '~1.7.12', '>=1.7.0', '1.7.x', '1.7', 'latest', '']) {
      writeFileSync(pkgPath, JSON.stringify({ devDependencies: { 'github-actionlint': bad } }))
      assert.throws(() => resolvePinnedVersion(pkgPath), InputError, JSON.stringify(bad))
    }
    writeFileSync(pkgPath, JSON.stringify({ devDependencies: {} }))
    assert.throws(() => resolvePinnedVersion(pkgPath), InputError)
    writeFileSync(pkgPath, 'not json at all')
    assert.throws(() => resolvePinnedVersion(pkgPath), InputError)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('platformAsset: upstream asset names and release URLs; other combos are out of scope', () => {
  assert.deepEqual(platformAsset('1.7.12', 'linux', 'x64'), {
    assetName: 'actionlint_1.7.12_linux_amd64.tar.gz',
    ext: 'tar.gz',
    url: 'https://github.com/rhysd/actionlint/releases/download/v1.7.12/actionlint_1.7.12_linux_amd64.tar.gz',
  })
  assert.equal(
    platformAsset('1.7.12', 'darwin', 'arm64')?.assetName,
    'actionlint_1.7.12_darwin_arm64.tar.gz',
  )
  assert.equal(
    platformAsset('1.7.12', 'win32', 'x64')?.assetName,
    'actionlint_1.7.12_windows_amd64.zip',
  )
  for (const [platform, arch] of [
    ['freebsd', 'x64'],
    ['linux', 'arm'],
    ['linux', 'ia32'],
    ['sunos', 'x64'],
  ]) {
    assert.equal(platformAsset('1.7.12', platform, arch), null, `${platform}/${arch}`)
  }
})

test('platformAsset: every supported combo has a pinned checksum — the map stays in step with upstream naming', () => {
  for (const [platform, arch] of [
    ['linux', 'x64'],
    ['linux', 'arm64'],
    ['darwin', 'x64'],
    ['darwin', 'arm64'],
    ['win32', 'x64'],
    ['win32', 'arm64'],
  ]) {
    const asset = platformAsset('1.7.12', platform, arch)
    assert.notEqual(asset, null, `${platform}/${arch}`)
    assert.ok(realEntries.has(asset.assetName), `${asset.assetName} is not in the pinned file`)
  }
})

test('ensureBinary: a cached archive is verified and installed executable — the installed binary is re-derived every run', async () => {
  const fixture = makeCacheWithArchive()
  try {
    const first = await ensureBinary({
      version: '1.0.0',
      cacheDir: fixture.cacheDir,
      checksums: fixture.checksums,
      fetchImpl: mustNotFetch,
    })
    assert.equal(first.assetName, fixture.assetName)
    assert.equal(first.binaryPath, join(fixture.cacheDir, '1.0.0', 'actionlint'))
    // Independent oracles: the installed bytes are the fixture binary's
    // bytes, and the install made them executable though the source was 0644
    // (the exec-bit half is a POSIX fact — on win32 the mode carries no x
    // bit, so that oracle is gated off there).
    assert.deepEqual(readFileSync(first.binaryPath), fixture.binaryContent)
    if (process.platform !== 'win32') {
      assert.equal(statSync(first.binaryPath).mode & 0o111, 0o111)
    }
    // The installed binary is NOT trusted across runs: tamper it, and the
    // next delivery re-extracts from the just-verified archive. This is
    // the assertion a cache-if-exists short-circuit dies on — the exact
    // first-download-only regression this task exists to prevent.
    writeFileSync(first.binaryPath, 'tampered installed binary')
    const second = await ensureBinary({
      version: '1.0.0',
      cacheDir: fixture.cacheDir,
      checksums: fixture.checksums,
      fetchImpl: mustNotFetch,
    })
    assert.equal(second.binaryPath, first.binaryPath)
    assert.deepEqual(readFileSync(second.binaryPath), fixture.binaryContent)
    if (process.platform !== 'win32') {
      assert.equal(statSync(second.binaryPath).mode & 0o111, 0o111)
    }
  } finally {
    rmSync(fixture.root, { recursive: true, force: true })
  }
})

test('ensureBinary: a tampered pin reddens by asset name with both hashes (the mutation surface)', async () => {
  const fixture = makeCacheWithArchive()
  try {
    const real = sha256Of(readFileSync(fixture.archivePath))
    const tampered = `${real.slice(0, 63)}${real.endsWith('0') ? '1' : '0'}`
    const checksums = parseChecksums(`${tampered}  ${fixture.assetName}\n`)
    // The archive is already cached — the always-verify design must still
    // catch it: every run re-checks the archive against the pin.
    await assert.rejects(
      ensureBinary({
        version: '1.0.0',
        cacheDir: fixture.cacheDir,
        checksums,
        fetchImpl: mustNotFetch,
      }),
      (error) => {
        assert.ok(error instanceof VerificationError)
        for (const expected of [fixture.assetName, tampered, real]) {
          assert.ok(error.message.includes(expected), `${expected} in ${error.message}`)
        }
        return true
      },
    )
  } finally {
    rmSync(fixture.root, { recursive: true, force: true })
  }
})

test('ensureBinary: a version without a pinned entry is refused by asset name (a bump must re-pin)', async () => {
  const fixture = makeCacheWithArchive()
  try {
    await assert.rejects(
      ensureBinary({
        version: '1.7.13',
        cacheDir: fixture.cacheDir,
        checksums: fixture.checksums,
        fetchImpl: mustNotFetch,
      }),
      (error) =>
        error instanceof InputError &&
        error.message.includes('actionlint_1.7.13_linux_amd64.tar.gz') &&
        error.message.includes('checksums.txt'),
    )
  } finally {
    rmSync(fixture.root, { recursive: true, force: true })
  }
})

test('ensureBinary: a corrupt archive under its real hash fails extraction by name', async () => {
  const root = tmp()
  try {
    const cacheDir = join(root, 'cache')
    mkdirSync(cacheDir)
    const garbage = 'this is not a tar archive at all'
    const assetName = 'actionlint_1.0.0_linux_amd64.tar.gz'
    writeFileSync(join(cacheDir, assetName), garbage)
    const checksums = parseChecksums(`${sha256Of(Buffer.from(garbage))}  ${assetName}\n`)
    await assert.rejects(
      ensureBinary({ version: '1.0.0', cacheDir, checksums, fetchImpl: mustNotFetch }),
      (error) =>
        error instanceof InputError && error.message.includes(`extraction of ${assetName} failed`),
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('ensureBinary: an archive without a root-level binary is refused (upstream layout drift)', async () => {
  const fixture = makeCacheWithArchive(['LICENSE.txt'])
  try {
    await assert.rejects(
      ensureBinary({
        version: '1.0.0',
        cacheDir: fixture.cacheDir,
        checksums: fixture.checksums,
        fetchImpl: mustNotFetch,
      }),
      (error) =>
        error instanceof InputError &&
        error.message.includes('carries no actionlint at the archive root'),
    )
  } finally {
    rmSync(fixture.root, { recursive: true, force: true })
  }
})

test('ensureBinary: an absent archive is fetched from the release URL once, then cached', async () => {
  const fixture = makeCacheWithArchive()
  const freshCache = join(fixture.root, 'fresh-cache')
  try {
    mkdirSync(freshCache)
    const archiveBytes = readFileSync(fixture.archivePath)
    const urls = []
    const fetchImpl = async (url) => {
      urls.push(url)
      return { ok: true, status: 200, arrayBuffer: async () => archiveBytes }
    }
    const first = await ensureBinary({
      version: '1.0.0',
      cacheDir: freshCache,
      checksums: fixture.checksums,
      fetchImpl,
    })
    assert.deepEqual(urls, [
      'https://github.com/rhysd/actionlint/releases/download/v1.0.0/actionlint_1.0.0_linux_amd64.tar.gz',
    ])
    // The fetched bytes are now the cached archive, and the installed
    // binary is still the fixture's content.
    assert.deepEqual(readFileSync(join(freshCache, fixture.assetName)), archiveBytes)
    assert.deepEqual(readFileSync(first.binaryPath), fixture.binaryContent)
    const second = await ensureBinary({
      version: '1.0.0',
      cacheDir: freshCache,
      checksums: fixture.checksums,
      fetchImpl,
    })
    assert.equal(urls.length, 1) // the archive is cached — no refetch
    assert.equal(second.binaryPath, first.binaryPath)
    assert.deepEqual(readFileSync(second.binaryPath), fixture.binaryContent)
  } finally {
    rmSync(fixture.root, { recursive: true, force: true })
  }
})

test('ensureBinary: a failed or corrupt download is a named refusal that leaves the cache empty', async () => {
  const fixture = makeCacheWithArchive()
  const freshCache = join(fixture.root, 'fresh-cache')
  try {
    mkdirSync(freshCache)
    const checksums = parseChecksums(
      `${sha256Of(readFileSync(fixture.archivePath))}  ${fixture.assetName}\n`,
    )
    await assert.rejects(
      ensureBinary({
        version: '1.0.0',
        cacheDir: freshCache,
        checksums,
        fetchImpl: async () => ({ ok: false, status: 404 }),
      }),
      (error) => error instanceof InputError && error.message.includes('HTTP 404'),
    )
    await assert.rejects(
      ensureBinary({
        version: '1.0.0',
        cacheDir: freshCache,
        checksums,
        fetchImpl: async () => {
          throw new Error('boom')
        },
      }),
      (error) => error instanceof InputError && error.message.includes('boom'),
    )
    // An HTTP 200 whose body does not match the pin is refused BEFORE the
    // bytes enter the cache (a bad download must not leave a permanently
    // mismatching archive behind); nothing stays behind, the message names
    // the asset and both hashes.
    await assert.rejects(
      ensureBinary({
        version: '1.0.0',
        cacheDir: freshCache,
        checksums,
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          arrayBuffer: async () => Buffer.from('an HTML error body, not the archive'),
        }),
      }),
      (error) => {
        assert.ok(error instanceof VerificationError)
        assert.ok(error.message.includes(fixture.assetName))
        return true
      },
    )
    // Nothing was written into the cache by the failed downloads.
    assert.deepEqual(readdirSync(freshCache), [])
  } finally {
    rmSync(fixture.root, { recursive: true, force: true })
  }
})

test('ensureBinary: an unsupported platform is a named refusal, not an unverified fallback', async () => {
  const cacheDir = tmp()
  try {
    await assert.rejects(
      ensureBinary({
        version: '1.7.12',
        platform: 'freebsd',
        arch: 'x64',
        cacheDir,
        checksums: realEntries,
        fetchImpl: mustNotFetch,
      }),
      (error) => error instanceof InputError && error.message.includes('freebsd/x64'),
    )
  } finally {
    rmSync(cacheDir, { recursive: true, force: true })
  }
})
