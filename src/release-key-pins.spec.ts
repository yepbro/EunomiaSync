// The release-key pins (T-229, D-484). SEC-011's two halves each get a
// falsifiable form here: "the private update signing key is stored
// outside the repository" becomes a tracked-tree scan that reddens on
// key material, and "a public key built into the app" (UPD-003) plus
// the rotation runbook (docs/release-keys.md) get shape and
// truthfulness pins. The acceptance criterion the card names — "the
// key is not in the repository; the rotation procedure is described" —
// is exactly what these four tests watch. The fourth pin (T-565,
// closing the t558-r1 follow-up) guards the pointer itself: no other
// test reads SECURITY.md, so its "Update Signing Keys" link to the
// runbook could be stranded by a runbook rename silently — the pin
// extracts the markdown link's target and asserts that file exists.
//
// The scan's oracle is the key MATERIAL's format, not any value this
// repository happens to carry: a Tauri CLI private key is a
// base64-wrapped minisign-style secret box (one long standalone
// base64 line — observed on the generated pair; D-484 records the
// shape), a classic minisign/rsign secret is two plaintext lines with
// an untrusted-comment header naming the secret key, and OpenSSL/SSH
// style material travels in PEM blocks. Probes, in order: tracked file
// NAMES ending in `.key` (the CLI's private-half spelling; the `.pub`
// sibling is public and stays allowed); PEM private-key blocks;
// line-anchored plaintext secret headers; and standalone base64 lines
// long enough to be a wrapped secret box, decoded and probed for the
// same header. Anchoring keeps this file's own pattern constants from
// matching (a quoted regex mid-line never satisfies a column-0
// anchor), so the scan needs no self-exemption — an exemption would be
// the one path a hidden key could take.
//
// Mutation-verified per prong (D-484): a staged `probe.key` file, an
// appended plaintext secret header, an appended PEM block, and an
// appended wrapped-secret base64 line each redden the scan by name;
// garbage and empty values in `plugins.updater.pubkey` redden the
// shape pin; a stale key id in docs/release-keys.md reddens the
// cross-check; a renamed docs/release-keys.md reddens the pointer pin
// (T-565).
//
// Stated limits (rule 6's honesty): a secret pasted WITHOUT its header
// line, or base64 wrapped mid-prose rather than on its own line, is
// out of the probes' reach; git HISTORY is not scanned either — a key
// committed in one commit and deleted in a later one stays in history
// while this pin reads only the current tree, and the rotation
// procedure (docs/release-keys.md) is the repair for that case; and
// the PASSWORD is ungreppable by content by design — a content probe
// for a specific password value would have to state it, here, in a
// tracked file. The password's safety rests on the generation rules
// (gitignored paths only, `git check-ignore` + clean `git status` at
// commit time, D-484) and on review. Binary files (icons,
// lockfile-adjacent blobs) are skipped by a NUL-in-head heuristic —
// key material is text. Line splitting honors CRLF so a Windows-side
// commit of a wrapped box stays visible to the base64 probe (the
// round-1 P3-4 fix: a bare `\n` split left the `\r` on the line and
// the `$` anchor then rejected it).
//
// Placement at the src root is D-367's ruling (no src/ subdirectory
// owns the repo-root manifests; vitest collects only
// src/**/*.spec.ts). The config's Rust-side shape pin
// (config_tests.rs, D-229) is the twin of the shape test here: it
// runs the plugin's own decode chain (base64 → minisign-verify); this
// file mirrors the chain's Node-side half so the frontend suite
// reddens too when the config loses its key — the two pins agree on
// every value the card shipped.
//
// @ts-expect-error node builtins are not part of the src tsconfig
// project (the version-pin.spec.ts house pattern): once node types are
// added this directive becomes unused and typecheck FAILS until it is
// deleted (the cue to remove it).
import { existsSync, readFileSync } from 'node:fs'
// @ts-expect-error same house pattern, same removal cue.
import { fileURLToPath } from 'node:url'
// @ts-expect-error same house pattern, same removal cue.
import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

// The variable indirection is load-bearing (the version-pin.spec.ts
// pattern): vite statically rewrites `new URL('<literal>', …)` into an
// asset reference, and the repo-root manifests are no assets.
const readSource = (relative: string): string =>
  readFileSync(new URL(relative, import.meta.url), 'utf8')

// The tracked-file oracle is git itself: `git ls-files` answers
// "what is the repository", where a filesystem walk would also see
// gitignored — and key-carrying — paths. Derived from the spec file's
// own URL so a nested vitest cwd cannot mis-scope the scan, through
// fileURLToPath so a Windows pathname (`/C:/…` from a raw `.pathname`)
// keeps working (the round-1 P3-6 fix). The moduleUrl indirection is
// load-bearing: vite rewrites `new URL('<literal>', import.meta.url)`
// into an asset reference (the version-pin.spec.ts lesson) — the base
// must travel through a variable to stay a real file URL.
const moduleUrl = import.meta.url
const repoRoot = fileURLToPath(new URL('../', moduleUrl))

/** Runs git and returns its status with both streams; never throws. */
const git = (args: string[]): { status: number | null; stdout: string; stderr: string } => {
  const run = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' })
  return { status: run.status, stdout: run.stdout ?? '', stderr: run.stderr ?? '' }
}

/** Lists the git-tracked files, or throws loudly — a scan that cannot see the tree must not pass. */
const trackedFiles = (): string[] => {
  const run = git(['ls-files', '-z'])
  if (run.status !== 0) {
    throw new Error(
      `git ls-files failed (status ${String(run.status)}) — the key-material scan has no tracked-file list: ${run.stderr.trim()}`,
    )
  }
  return run.stdout.split('\0').filter((path) => path !== '')
}

// The probes — format literals of the key formats, each anchored or
// shaped so this file's own constants cannot satisfy them (see the
// header). The secret-header probe's alternatives are the two known
// spellings of the minisign-family secret box header: classic minisign
// and rsign (the family the Tauri CLI's boxed form decodes to). The
// long-line probe splits CRLF-aware so a Windows-side commit of the
// boxed form stays visible (round-1 P3-4).
const SECRET_HEADER_PROBE = /^untrusted comment: (?:minisign|rsign)(?: encrypted)? secret key/m
const PEM_PRIVATE_KEY_PROBE = /-----BEGIN[ A-Z0-9]*PRIVATE KEY-----/
const LONG_BASE64_LINE = /^[A-Za-z0-9+/]{200,}={0,2}$/

/**
 * The minisign public key box: `Ed` + 8-byte key id + 32-byte key → 42
 * bytes → 56 base64 chars. The full standard alphabet (round-1 P2-1:
 * the first spelling dropped `0` and would have rejected ~56 % of
 * legitimately generated keys on the NEXT rotation — the one procedure
 * this pin exists to keep honest).
 */
const PUBLIC_KEY_LINE = /^RW[A-Za-z0-9+/]{54}$/
const PUBLIC_KEY_COMMENT = /^untrusted comment: minisign public key: ([0-9A-F]{16})$/

/**
 * Scans one tracked file's text for private-key material, answering the
 * probe descriptions it tripped. Reports paths and probes only — never
 * file content (rule 8: diagnostics carry names and codes).
 */
const scanForKeyMaterial = (path: string, text: string): string[] => {
  if (text.slice(0, 8000).includes('\0')) return [] // binary head — key material is text
  const hits: string[] = []
  if (PEM_PRIVATE_KEY_PROBE.test(text)) hits.push(`${path}: a PEM private-key block`)
  if (SECRET_HEADER_PROBE.test(text)) hits.push(`${path}: a plaintext minisign-style secret header`)
  for (const line of text.split(/\r?\n/)) {
    if (!LONG_BASE64_LINE.test(line)) continue
    // A wrapped secret box decodes to the same two-line header form.
    // Undecodable long lines are skipped: they are not any known key
    // format (the real boxes are exact-length base64).
    try {
      if (SECRET_HEADER_PROBE.test(atob(line))) {
        hits.push(`${path}: a base64-wrapped secret box line`)
      }
    } catch {
      // not base64 — not this probe's material
    }
  }
  return hits
}

// The config half: read, decode, and extract the public key's facts,
// mirroring the plugin's decode chain (base64 → UTF-8 two-line key →
// box structure) so a key the updater could never use fails here.
const readUpdaterPubkey = (): { value: string; keyId: string; keyLine: string } => {
  const parsed: unknown = JSON.parse(readSource('../src-tauri/tauri.conf.json'))
  const plugins = (parsed as { plugins?: unknown }).plugins
  const updater = (plugins as { updater?: unknown } | undefined)?.updater
  const pubkey = (updater as { pubkey?: unknown } | undefined)?.pubkey
  if (typeof pubkey !== 'string' || pubkey === '') {
    throw new Error(
      'src-tauri/tauri.conf.json carries no plugins.updater.pubkey string — the pin has nothing to decode',
    )
  }
  let keyText: string
  try {
    keyText = atob(pubkey)
  } catch {
    throw new Error('the updater pubkey is not decodable base64 (the plugin decodes it before use)')
  }
  // The shipped form ends with a single newline (the .pub file's
  // content); strip that one only — more is a malformed tail.
  const lines = (keyText.endsWith('\n') ? keyText.slice(0, -1) : keyText).split('\n')
  if (lines.length !== 2) {
    throw new Error(
      `the updater pubkey must decode to the two-line minisign public key, got ${lines.length} line(s)`,
    )
  }
  const comment = PUBLIC_KEY_COMMENT.exec(lines[0])
  if (comment === null) {
    throw new Error(
      'the updater pubkey comment line must name the minisign public key and its 16-hex id',
    )
  }
  return { value: pubkey, keyId: comment[1], keyLine: lines[1] }
}

const pubkey = readUpdaterPubkey()

describe('the release-key pins (T-229, SEC-011, D-484)', () => {
  it('the tracked tree carries no private update-signing key material', () => {
    const files = trackedFiles()
    expect(
      files.length,
      'git ls-files answered an empty tree — the scan saw nothing',
    ).toBeGreaterThan(0)
    const violations: string[] = []
    for (const path of files) {
      if (/(?:^|\/)[^/]*\.key$/.test(path)) {
        violations.push(`${path}: a tracked file with the private-key spelling`)
      }
      violations.push(...scanForKeyMaterial(path, readSource(`../${path}`)))
    }
    expect(
      violations,
      'private update-signing key material in the repository (SEC-011: the private key lives outside it — see docs/release-keys.md)',
    ).toEqual([])
  })

  it('the config pubkey is present and shaped like a minisign public key', () => {
    expect(pubkey.value).toMatch(/^[A-Za-z0-9+/]+={0,2}$/)
    expect(pubkey.keyLine, 'the key line must be the 56-char minisign Ed25519 box').toMatch(
      PUBLIC_KEY_LINE,
    )
    // The box structure the plugin's verifier parses: algorithm `Ed`,
    // 8-byte key id, 32-byte Ed25519 key — 42 bytes total.
    const box = atob(pubkey.keyLine)
    expect(box.length, 'the minisign public key box is 42 bytes').toBe(42)
    expect([box.charCodeAt(0), box.charCodeAt(1)], 'the box algorithm is Ed (Ed25519)').toEqual([
      0x45, 0x64,
    ])
  })

  it("docs/release-keys.md names the config's current key id", () => {
    // Equality against the runbook's own "Key id:" line, not a whole-
    // document containment: the runbook also names the RETIRED id in
    // its history sentence, so a loose `toContain` stayed green while
    // the config carried the old key (the mutation battery's false-
    // green incident; the round-1 P2-2 fix). The line anchor is the
    // cross-check the runbook's rotation step 3 promises.
    const doc = readSource('../docs/release-keys.md')
    const docId = /^- Key id: `([0-9A-F]{16})`/m.exec(doc)?.[1]
    if (docId === undefined) {
      throw new Error(
        'docs/release-keys.md lost its "Key id:" line — the runbook has no current-instance key id to check',
      )
    }
    expect(
      docId,
      `docs/release-keys.md names key id ${docId} but the config carries ${pubkey.keyId} — a rotation must update the config AND the runbook together (see its rotation section)`,
    ).toBe(pubkey.keyId)
  })

  it("SECURITY.md's pointer at docs/release-keys.md targets an existing file", () => {
    // The pointer pin (T-565, closing the t558-r1 follow-up): the
    // markdown link to the runbook is the only such link in a doc no
    // other test reads, so a runbook rename could strand it silently.
    // The anchor is the link FORM whose target names the runbook —
    // the extracted value is whatever the pointer actually says (the
    // link text is not assumed; a #fragment or a quoted title after
    // the path is tolerated and stripped — the path is what gets
    // checked), and the assertion checks the existence of that
    // repo-root-relative path, the root a root-level SECURITY.md's
    // relative links render against. The match is the first such
    // link in SECURITY.md, and the anchor ends on the runbook's
    // basename, neighbor-pin style: a rename that changes the
    // basename must update this link AND this pin together, while a
    // relocation that keeps the basename is followed automatically.
    const security = readSource('../SECURITY.md')
    const target = /\[[^\]]+\]\(([^()\s#]*release-keys\.md)(?:#[^)\s]*)?(?:\s+"[^"]*")?\)/.exec(
      security,
    )?.[1]
    if (target === undefined) {
      throw new Error(
        'SECURITY.md lost its markdown link to docs/release-keys.md — the pointer pin has no target to resolve',
      )
    }
    expect(
      existsSync(new URL(`../${target}`, moduleUrl)),
      `SECURITY.md's link targets "${target}", which does not exist in the repository — a runbook rename must update the pointer (docs/release-keys.md is the pinned target)`,
    ).toBe(true)
  })
})
