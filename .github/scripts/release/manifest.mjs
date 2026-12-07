#!/usr/bin/env node
// latest.json assembly for the updater feed (T-234, spec §14 REL-001,
// D-27; phased by T-581/D-519): the manifest the stable endpoint serves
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
// - `notes` / `pub_date` — from CHANGELOG.md via notes.mjs (REL-002); the
//   same values serve every phase of a staged release.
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
// PHASING (T-581, D-519 — the staged-release strategy). The release ships
// its platforms in the fixed order linux → windows → macos, and this
// script judges where a run's artifact tree stands in that order:
// - `--phase <p>` (required) — the platform phase this run ships. The
//   artifact tree is validated as an ACCUMULATED set: every file must land
//   in exactly one known slot (the D-234 whole-tree rule, unchanged), the
//   filled slots must form whole phases of the fixed order (a partial
//   phase is refused), those phases must be a gap-free PREFIX of the order
//   (macOS cannot join before Windows has), and the run's own phase must
//   be present. `platforms` then carries exactly the present phases' keys
//   — latest.json is valid at every step with only the shipped platforms
//   (the D-519 incremental-manifest rule). A re-run of an EARLIER phase
//   over a draft that already carries later ones is the repair path: the
//   prefix contains it, the new files replace the old (the workflow copies
//   the phase's artifacts last and uploads with --clobber), and the
//   manifest is rebuilt over the whole accumulated tree.
// - `--solo` — the rehearsal mode (the workflow's branch dry run): the
//   tree must be exactly this phase's own artifact set, nothing else, and
//   `platforms` carries only this phase's keys. The accumulation half
//   needs the tag run's draft, which a branch does not have.
//
// Exit codes: 0 — latest.json written; 2 — usage error or an input the
// script refuses to judge (missing/duplicated/stray artifacts, a partial
// phase, a gap in the fixed order, malformed signatures, a bad repo or
// changelog). There is no exit-1 class: the script judges nothing that
// could "pass with findings".
//
// Usage, from the repo root:
//   node .github/scripts/release/manifest.mjs \
//     --repo yepbro/EunomiaSync --version 0.1.0 --phase linux \
//     --changelog CHANGELOG.md --artifacts <dir> \
//     --notes-out <notes.txt> --out <latest.json> [--solo]
// Tests: node --test .github/scripts/release/manifest.test.mjs
import { readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ChangelogError, InputError, releaseNotes } from './notes.mjs'
import { PHASES, PHASE_ORDER, isKnownPhase, phaseOfSlot } from './phases.mjs'
import { VERSION_PATTERN } from './version.mjs'

export class ManifestInputError extends InputError {}

/**
 * The slots a release artifact tree can fill, each with its file-name
 * pattern. The slot→platform-key binding lives HERE only (phases.mjs
 * names slots, never keys); the emission order of the platforms map is
 * the phase order (linux deb, linux AppImage, Windows, macOS arm64,
 * macOS x64 — deterministic output; the plugin deserializes into a
 * HashMap, so only determinism matters, not the order itself).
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

/** slot name → platform key (undefined for the sig and dmg slots). */
const SLOT_KEY = new Map(ASSET_SLOTS.map(({ slot, key }) => [slot, key]))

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
 * Classify the artifact tree into the slots. Returns a Map from slot
 * name to file path for every slot that is filled (each with exactly
 * one file — a duplicate reddens). Refuses (ManifestInputError) on a
 * file no pattern claims. Completeness is NOT judged here: which slots
 * a phase's run must fill is the phase resolver's job (below).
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
  const duplicated = []
  for (const [slot, paths] of bySlot) {
    if (paths.length > 1)
      duplicated.push(`${slot} (${paths.map((p) => p.split(/[\\/]/).pop()).join(', ')})`)
  }
  if (duplicated.length > 0) {
    throw new ManifestInputError(`a platform's artifacts are duplicated — ${duplicated.join('; ')}`)
  }
  return new Map(
    [...bySlot].filter(([, paths]) => paths.length === 1).map(([slot, [path]]) => [slot, path]),
  )
}

/**
 * Judge where the filled slots stand in the fixed phase order, for a
 * run shipping `phase` (solo: the branch rehearsal mode). Returns the
 * present phases, in order. Refuses (ManifestInputError) on:
 * - an unknown phase name;
 * - the run's own phase incomplete (its slots not all filled);
 * - a filled slot belonging to no complete phase (a partial platform
 *   set — a phase never ships half);
 * - solo mode with any other complete phase present;
 * - a gap in the prefix (a later phase present while an earlier one is
 *   not — the fixed order enforcement).
 */
export function resolvePresentPhases(filledSlots, { phase, solo }) {
  if (!isKnownPhase(phase)) {
    throw new ManifestInputError(
      `unknown phase ${JSON.stringify(phase)} — the fixed order is ${PHASE_ORDER.join(' -> ')}`,
    )
  }
  const missingOwn = PHASES[phase].slots.filter((slot) => !filledSlots.has(slot))
  if (missingOwn.length > 0) {
    throw new ManifestInputError(
      `the ${phase} phase's artifact set is incomplete — missing ${missingOwn.join(', ')}`,
    )
  }
  const present = PHASE_ORDER.filter((name) =>
    PHASES[name].slots.every((slot) => filledSlots.has(slot)),
  )
  const presentSlots = new Set(present.flatMap((name) => PHASES[name].slots))
  for (const slot of filledSlots.keys()) {
    if (!presentSlots.has(slot)) {
      const owner = phaseOfSlot(slot)
      const ownerMissing = PHASES[owner].slots.filter((s) => !filledSlots.has(s))
      throw new ManifestInputError(
        `${slot} is present but the ${owner} phase is incomplete (missing ` +
          `${ownerMissing.join(', ')}) — a platform's artifact set is all-or-nothing`,
      )
    }
  }
  if (solo) {
    // In solo mode the phase's own set stands alone: the own-completeness
    // check above puts `phase` in `present`, and no other complete phase
    // may ride along. The prefix rule does not apply — a branch rehearsal
    // of a later phase has no draft to accumulate the earlier ones from.
    const extra = present.filter((name) => name !== phase)
    if (extra.length > 0) {
      throw new ManifestInputError(
        `a solo ${phase} run may carry only its own artifacts — the complete ` +
          `${extra.join(' and ')} phase set is present too`,
      )
    }
    return present
  }
  for (const [index, name] of present.entries()) {
    if (name !== PHASE_ORDER[index]) {
      throw new ManifestInputError(
        `the ${name} phase cannot ship before the ${PHASE_ORDER[index]} phase — ` +
          `the fixed order is ${PHASE_ORDER.join(' -> ')}`,
      )
    }
  }
  return present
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
 * `changelogText` feeds notes/pub_date via notes.mjs; `artifactsDir` is
 * the accumulated tree (the phase's artifacts merged over the draft's);
 * `phase`/`solo` phase the validation (the header comment). Returns
 * { manifest, notes, pubDate, assetNames, presentPhases }.
 */
export function buildManifest({ repo, version, changelogText, artifactsDir, phase, solo }) {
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
  const presentPhases = resolvePresentPhases(slots, { phase, solo: solo === true })
  const assetNames = [...slots.values()].map((path) => path.split(/[\\/]/).pop()).sort()
  const platforms = {}
  for (const phaseName of presentPhases) {
    for (const slot of PHASES[phaseName].slots) {
      const key = SLOT_KEY.get(slot)
      if (key === undefined) continue // sig and dmg slots are not platform entries
      const artifact = slots.get(slot)
      const signaturePath = slots.get(`${slot}-sig`)
      if (artifact === undefined || signaturePath === undefined) {
        // The phase battery pins every key-bearing slot's -sig twin into
        // the same phase, so this is the model itself being inconsistent.
        throw new ManifestInputError(`slot set is inconsistent around ${slot}`)
      }
      const name = artifact.split(/[\\/]/).pop()
      platforms[key] = {
        signature: readSignature(signaturePath),
        url: `https://github.com/${repo}/releases/download/v${version}/${name}`,
      }
    }
  }
  return {
    manifest: { version, notes, pub_date: pubDate, platforms },
    notes,
    pubDate,
    assetNames,
    presentPhases,
  }
}

function parseArgs(argv) {
  const valued = [
    '--repo',
    '--version',
    '--phase',
    '--changelog',
    '--artifacts',
    '--notes-out',
    '--out',
  ]
  const valueless = ['--solo']
  const values = {}
  let solo = false
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]
    if (valueless.includes(flag)) {
      if (solo) return { error: `${flag} given twice` }
      solo = true
      continue
    }
    if (!valued.includes(flag)) {
      return { error: `unknown or incomplete flag ${JSON.stringify(flag ?? '')}` }
    }
    const value = argv[i + 1]
    if (value === undefined || valued.includes(value) || valueless.includes(value)) {
      return { error: `flag ${flag} needs a value` }
    }
    if (Object.prototype.hasOwnProperty.call(values, flag)) {
      return { error: `${flag} given twice` }
    }
    values[flag] = value
    i += 1
  }
  const absent = valued.filter((flag) => !(flag in values))
  if (absent.length > 0) return { error: `missing ${absent.join(' ')}` }
  return { values, solo }
}

function main(argv) {
  const { values, solo, error } = parseArgs(argv)
  if (error !== undefined) {
    console.error(`release: ${error}`)
    console.error(
      'usage: manifest.mjs --repo <owner/name> --version <X.Y.Z> ' +
        '--phase <linux|windows|macos> [--solo] --changelog <CHANGELOG.md> ' +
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
      phase: values['--phase'],
      solo,
    })
  } catch (buildError) {
    if (!(buildError instanceof InputError)) throw buildError
    console.error(`release: ${buildError.message}`)
    return 2
  }
  try {
    writeFileSync(values['--out'], `${JSON.stringify(built.manifest, null, 2)}\n`)
    writeFileSync(values['--notes-out'], `${built.notes}\n`)
  } catch (writeError) {
    console.error(`release: cannot write the output files: ${writeError.message}`)
    return 2
  }
  console.log(
    `release: latest.json for v${values['--version']} (${values['--phase']} phase${solo ? ', solo' : ''}; ` +
      `platforms ${Object.keys(built.manifest.platforms).join(', ')}; ${built.assetNames.length} assets; ` +
      `pub_date ${built.pubDate})`,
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
