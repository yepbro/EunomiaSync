#!/usr/bin/env node
// latest.json assembly for the updater feed (T-234, spec §14 REL-001,
// D-27): the manifest the stable endpoint serves
// (https://github.com/yepbro/EunomiaSync/releases/latest/download/latest.json,
// pinned in src-tauri/tauri.conf.json since D-229) and every installed app
// fetches on its update check.
//
// The schema is tauri-plugin-updater 2.14.1's Static Format, verified
// against the installed plugin source (Cargo.lock; updater.rs):
//   { version, notes, pub_date, platforms: { <target>: { url, signature } } }
// - `version` — semver; the signature's trusted comment embeds the version
//   the artifact was signed for, and the plugin compares the two
//   (verify_signed_version) — so this must be exactly the built app's
//   version, which the caller passes from the version agreement gate.
// - `notes` / `pub_date` — from CHANGELOG.md via notes.mjs (REL-002).
// - `platforms` keys — the updater looks up `{os}-{arch}-{installer}` first,
//   then `{os}-{arch}` (get_urls). The keys emitted here and why:
//   * `windows-x86_64` — the fallback key an NSIS-installed app resolves
//     (`windows-x86_64-nsis` is tried first, then this); one Windows
//     artifact, so the fallback serves every lookup.
//   * `darwin-aarch64`, `darwin-x86_64` — the fallback keys for the two
//     macOS architectures (macOS always resolves `-app` first, then plain).
//   * `linux-x86_64-deb` and `linux-x86_64-appimage` — QUALIFIED: a deb-
//     installed app runs install_deb on the downloaded bytes and an
//     AppImage-installed one runs install_appimage, so one plain
//     `linux-x86_64` key cannot serve both install types (updater.rs
//     install_inner). Each Linux install type gets its own entry.
// - `url` — https://github.com/<repo>/releases/download/v<version>/<asset>;
//   the release workflow's tag check (version.mjs) guarantees the release
//   tag is exactly v<version>.
// - `signature` — the content of the `.sig` file the Tauri CLI wrote next
//   to the artifact (base64 of the two-line minisign signature — the exact
//   value the plugin's base64_to_string + Signature::decode chain expects).
//
// The artifact tree is validated as a whole: every file must land in
// exactly one known slot (one NSIS setup + sig, one dmg + updater archive +
// sig per macOS arch, one deb + sig, one AppImage + sig), each slot must
// have exactly one file, and every `.sig` must be a non-empty single base64
// line. A stray or missing file fails the assembly — the release draft then
// never carries a manifest the updater would reject later.
//
// Exit codes: 0 — latest.json written; 2 — usage error or an input the
// script refuses to judge (missing/duplicate/stray artifacts, malformed
// signatures, a bad repo or changelog). There is no exit-1 class: the
// script judges nothing that could "pass with findings".
//
// Usage, from the repo root:
//   node .github/scripts/release/manifest.mjs \
//     --repo yepbro/EunomiaSync --version 0.1.0 \
//     --changelog CHANGELOG.md --artifacts <dir> \
//     --notes-out <notes.txt> --out <latest.json>
// Tests: node --test .github/scripts/release/manifest.test.mjs
import { readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ChangelogError, InputError, releaseNotes } from './notes.mjs'
import { VERSION_PATTERN } from './version.mjs'

export class ManifestInputError extends InputError {}

/**
 * The slots a release artifact tree must fill, each with its file-name
 * pattern. Order is the emission order of the platforms map (Windows,
 * macOS arm64, macOS x64, Linux deb, Linux AppImage — deterministic
 * output; the file names themselves carry the architecture).
 */
export const ASSET_SLOTS = [
  { slot: 'windows-setup', key: 'windows-x86_64', pattern: /_x64-setup\.exe$/ },
  { slot: 'windows-setup-sig', pattern: /_x64-setup\.exe\.sig$/ },
  { slot: 'dmg-aarch64', pattern: /_aarch64\.dmg$/ },
  { slot: 'dmg-x64', pattern: /_x64\.dmg$/ },
  { slot: 'updater-aarch64', key: 'darwin-aarch64', pattern: /_aarch64\.app\.tar\.gz$/ },
  { slot: 'updater-aarch64-sig', pattern: /_aarch64\.app\.tar\.gz\.sig$/ },
  { slot: 'updater-x64', key: 'darwin-x86_64', pattern: /_x64\.app\.tar\.gz$/ },
  { slot: 'updater-x64-sig', pattern: /_x64\.app\.tar\.gz\.sig$/ },
  { slot: 'deb', key: 'linux-x86_64-deb', pattern: /_amd64\.deb$/ },
  { slot: 'deb-sig', pattern: /_amd64\.deb\.sig$/ },
  { slot: 'appimage', key: 'linux-x86_64-appimage', pattern: /_amd64\.AppImage$/ },
  { slot: 'appimage-sig', pattern: /_amd64\.AppImage\.sig$/ },
]

/** Every regular file under `dir`, recursively, as absolute paths. */
export function walkFiles(dir) {
  let entries
  try {
    entries = readdirSync(dir)
  } catch (error) {
    throw new ManifestInputError(`cannot read artifact directory ${dir}: ${error.message}`)
  }
  const files = []
  for (const entry of entries) {
    const path = join(dir, entry)
    let stats
    try {
      stats = statSync(path)
    } catch (error) {
      throw new ManifestInputError(`cannot stat ${path}: ${error.message}`)
    }
    if (stats.isDirectory()) files.push(...walkFiles(path))
    else if (stats.isFile()) files.push(path)
    else throw new ManifestInputError(`${path} is neither a file nor a directory`)
  }
  return files
}

/**
 * Classify the artifact tree into the slots. Returns a Map from slot name
 * to file path. Refuses (ManifestInputError) on: a file no pattern claims,
 * a pattern claiming two files, or an unfilled slot.
 */
export function classifyArtifacts(dir) {
  const files = walkFiles(dir)
  const bySlot = new Map(ASSET_SLOTS.map(({ slot }) => [slot, []]))
  for (const file of files) {
    const name = file.split(/[\\/]/).pop()
    const slots = ASSET_SLOTS.filter(({ pattern }) => pattern.test(name))
    if (slots.length === 0) {
      throw new ManifestInputError(
        `unrecognized release artifact ${JSON.stringify(name)} — every file in the tree must ` +
          'be one of the shipped artifacts or its .sig',
      )
    }
    // Overlapping patterns would be a bug in ASSET_SLOTS itself.
    if (slots.length > 1) {
      throw new ManifestInputError(
        `${name} matches slots ${slots.map((s) => s.slot).join(', ')} — ambiguous pattern set`,
      )
    }
    bySlot.get(slots[0].slot).push(file)
  }
  const missing = []
  const duplicated = []
  for (const [slot, paths] of bySlot) {
    if (paths.length === 0) missing.push(slot)
    else if (paths.length > 1)
      duplicated.push(`${slot} (${paths.map((p) => p.split(/[\\/]/).pop()).join(', ')})`)
  }
  if (missing.length > 0 || duplicated.length > 0) {
    const report = [
      ...(missing.length > 0 ? [`missing: ${missing.join(', ')}`] : []),
      ...(duplicated.length > 0 ? [`duplicated: ${duplicated.join(', ')}`] : []),
    ].join('; ')
    throw new ManifestInputError(`the artifact tree is not the full release set — ${report}`)
  }
  return new Map([...bySlot].map(([slot, [path]]) => [slot, path]))
}

/** A `.sig` file's content: one non-empty base64 line, trimmed. */
export function readSignature(path) {
  let raw
  try {
    raw = readFileSync(path, 'utf8')
  } catch (error) {
    throw new ManifestInputError(`cannot read signature ${path}: ${error.message}`)
  }
  const signature = raw.trim()
  if (signature === '' || signature.includes('\n')) {
    throw new ManifestInputError(`signature ${path} is not a single non-empty line`)
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(signature)) {
    throw new ManifestInputError(`signature ${path} is not base64 (the minisign box form)`)
  }
  return signature
}

/**
 * The complete manifest object (also the exact JSON shape written out).
 * `changelogText` feeds notes/pub_date via notes.mjs; `artifactsDir` is the
 * classified tree. Returns { manifest, notes, pubDate, assetNames }.
 */
export function buildManifest({ repo, version, changelogText, artifactsDir }) {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    throw new ManifestInputError(`repo must be owner/name, got ${JSON.stringify(repo)}`)
  }
  if (!VERSION_PATTERN.test(version)) {
    throw new ManifestInputError(
      `version must be X.Y.Z (SemVer core), got ${JSON.stringify(version)}`,
    )
  }
  // A notes problem (a missing section, an empty one) is a refusal at this
  // seam: the manifest cannot be built without its notes, so the notes
  // module's ChangelogError is re-labeled ManifestInputError with the same
  // message — this CLI has no "pass with findings" exit path.
  let notesPayload
  try {
    notesPayload = releaseNotes(changelogText, version)
  } catch (error) {
    if (error instanceof InputError || error instanceof ChangelogError) {
      throw new ManifestInputError(error.message)
    }
    throw error
  }
  const { notes, pubDate } = notesPayload
  const slots = classifyArtifacts(artifactsDir)
  const assetNames = [...slots.values()].map((path) => path.split(/[\\/]/).pop()).sort()
  const platforms = {}
  for (const { slot, key } of ASSET_SLOTS) {
    if (key === undefined) continue // sig and dmg slots are not platform entries
    const artifact = slots.get(slot)
    const signaturePath = slots.get(`${slot}-sig`)
    if (artifact === undefined || signaturePath === undefined) {
      // classifyArtifacts fills every declared slot, so this is ASSET_SLOTS
      // itself being inconsistent — a slot with a key must have an artifact
      // slot and a `<slot>-sig` twin.
      throw new ManifestInputError(`slot set is inconsistent around ${slot}`)
    }
    const name = artifact.split(/[\\/]/).pop()
    platforms[key] = {
      signature: readSignature(signaturePath),
      url: `https://github.com/${repo}/releases/download/v${version}/${name}`,
    }
  }
  return { manifest: { version, notes, pub_date: pubDate, platforms }, notes, pubDate, assetNames }
}

function parseArgs(argv) {
  const required = ['--repo', '--version', '--changelog', '--artifacts', '--notes-out', '--out']
  const values = {}
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i]
    const value = argv[i + 1]
    if (!required.includes(flag) || value === undefined) {
      return { error: `unknown or incomplete flag ${JSON.stringify(flag ?? '')}` }
    }
    if (Object.prototype.hasOwnProperty.call(values, flag)) {
      return { error: `${flag} given twice` }
    }
    values[flag] = value
  }
  const absent = required.filter((flag) => !(flag in values))
  if (absent.length > 0) return { error: `missing ${absent.join(' ')}` }
  return { values }
}

function main(argv) {
  const { values, error } = parseArgs(argv)
  if (error !== undefined) {
    console.error(`release: ${error}`)
    console.error(
      'usage: manifest.mjs --repo <owner/name> --version <X.Y.Z> --changelog <CHANGELOG.md> ' +
        '--artifacts <dir> --notes-out <notes.txt> --out <latest.json>',
    )
    return 2
  }
  let changelogText
  try {
    changelogText = readFileSync(values['--changelog'], 'utf8')
  } catch (readError) {
    console.error(`release: cannot read ${values['--changelog']}: ${readError.message}`)
    return 2
  }
  let built
  try {
    built = buildManifest({
      repo: values['--repo'],
      version: values['--version'],
      changelogText,
      artifactsDir: values['--artifacts'],
    })
  } catch (buildError) {
    if (!(buildError instanceof InputError)) throw buildError
    console.error(`release: ${buildError.message}`)
    return 2
  }
  try {
    writeFileSync(values['--out'], `${JSON.stringify(built.manifest, null, 2)}\n`)
    writeFileSync(values['--notes-out'], `${built.notes}\n`)
  } catch (error) {
    console.error(`release: cannot write the output files: ${error.message}`)
    return 2
  }
  console.log(
    `release: latest.json for v${values['--version']} (${Object.keys(built.manifest.platforms).length} ` +
      `platforms, ${built.assetNames.length} assets, pub_date ${built.pubDate})`,
  )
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
