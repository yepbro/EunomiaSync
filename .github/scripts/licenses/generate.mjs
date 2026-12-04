#!/usr/bin/env node
// The dependency-licenses resource generator (T-235, REL-004, spec §5.3
// "License checks", §15.5): collects the licenses of the Rust and npm
// dependencies the SHIPPED app is built from, checks every expression
// against the repo's license policy, and emits the About window's list
// (DECISIONS.md D-481; the resource replaces the D-326 stub).
//
// Inputs are files, the checker's posture (check.mjs, D-184): the two
// inventories are the JSON of
//   cargo metadata --format-version 1 --locked
//   pnpm licenses list --prod --json
// written by the caller, so each producing command's exit status stays
// the caller's own. The POLICY is read from the two carriers, never
// embedded here: deny.toml [licenses] allow (the Rust side — cargo-deny's
// own config, so a deny.toml change like the planned BSL-1.0 entry lands
// with no generator change) and allow-list.txt (the npm twin, D-184).
//
// Compatibility: every collected expression must be satisfied by its
// side's allow-list under check.mjs's SPDX semantics (OR / AND / WITH /
// parentheses). One Rust-side normalization: crates declare slash forms
// ("MIT/Apache-2.0"), and cargo-deny treats "/" as an alternative
// separator exactly like OR (verified on this tree: `cargo deny list`
// shows winapi@0.3.9 under both MIT and Apache-2.0; `cargo deny check
// licenses` exits 0) — the generator rewrites "/" to " OR " before
// judging, the display keeps the declared string verbatim.
//
// Package scope: the SHIPPED app's dependencies. Rust — packages
// reachable from the workspace members over normal (kind null) and
// build resolve edges, dev-only packages out; npm — the --prod
// inventory. The dev-inclusive policy gates (cargo-deny, the check.mjs
// step) are unchanged; only the display list is prod-scoped.
//
// Output: one row per dependency, "name version — license" (the
// prototype's row format, docs/prototype/index.html 3909–3914), sorted
// by code-unit order and deduplicated — byte-identical on every run
// over the same inventories. The default target is the committed
// resource src/components/about/dependency-licenses.json (machine
// written like src/bindings.ts: regenerate, never hand-edit).
//
// Exit codes: 0 — policy green and (written or matching); 1 — at least
// one license outside the policy, or --check drift; 2 — a usage error,
// or input the generator refuses to judge (not JSON, a malformed
// inventory, a crate without a license expression, an unreadable
// policy). A generator that cannot see the tree never passes it.
//
// Usage, from the repo root:
//   cargo metadata --format-version 1 --locked > /tmp/cargo.json
//   pnpm licenses list --prod --json > /tmp/npm.json
//   node .github/scripts/licenses/generate.mjs --write /tmp/cargo.json /tmp/npm.json
//   node .github/scripts/licenses/generate.mjs --check /tmp/cargo.json /tmp/npm.json
// Tests: node --test .github/scripts/licenses/generate.test.mjs
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { InputError, checkInventory, isAllowed, parseAllowList } from './check.mjs'

const RESOURCE_URL = new URL(
  '../../../src/components/about/dependency-licenses.json',
  import.meta.url,
)
const RESOURCE_FILE = fileURLToPath(RESOURCE_URL)
const DENY_TOML_FILE = fileURLToPath(new URL('../../../deny.toml', import.meta.url))
const ALLOW_LIST_FILE = fileURLToPath(new URL('./allow-list.txt', import.meta.url))

/** The row format (the prototype's literal): "name version — license". */
export const ROW_SEPARATOR = ' — '

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * deny.toml [licenses] allow, parsed for the one shape this repo's file
 * has: a `[licenses]` table holding an `allow` array of quoted SPDX ids
 * (one per line, comments after `#`). The entries are then validated by
 * parseAllowList — the same id grammar and `WITH` form allow-list.txt
 * uses, so the two carriers are judged by one grammar. Anything else
 * (no [licenses] table, no allow array, an unquoted or non-id entry)
 * throws InputError: the policy carrier is read, never guessed.
 */
export function parseDenyTomlAllow(text) {
  const lines = text.split('\n')
  let index = 0
  // The [licenses] table.
  while (index < lines.length && !/^\s*\[licenses\]\s*(?:#.*)?$/.test(lines[index])) index += 1
  if (index === lines.length) throw new InputError('deny.toml: no [licenses] table')
  index += 1
  // Within the table, the allow key. Other keys (a future
  // confidence-threshold, private, ...) are ignored — the read must not
  // break on a legal deny.toml this repo may grow into; the next table
  // header ends the scan.
  let open = null
  while (index < lines.length) {
    const line = lines[index].split('#')[0].trim()
    if (line.startsWith('[')) break
    const match = line.match(/^allow\s*=\s*\[\s*(.*)$/)
    if (match !== null) {
      open = match
      break
    }
    index += 1
  }
  if (open === null) throw new InputError('deny.toml: no [licenses] allow array')
  // The array body: the fragment after the opening bracket, then the
  // following lines (comments already stripped) until its ']'.
  let body = `${open[1]}\n`
  let closed = open[1].includes(']')
  index += 1
  while (!closed) {
    if (index === lines.length) {
      throw new InputError('deny.toml: the [licenses] allow array is not closed')
    }
    const line = lines[index].split('#')[0]
    body += `${line}\n`
    if (line.includes(']')) closed = true
    index += 1
  }
  // A second allow key in the same table would be invalid TOML, and a
  // silent second read would fork the policy — refuse it loudly.
  for (let rest = index; rest < lines.length; rest += 1) {
    const line = lines[rest].split('#')[0].trim()
    if (line.startsWith('[')) break
    if (/^allow\s*=/.test(line)) throw new InputError('deny.toml: a second allow key in [licenses]')
  }
  // One quoted SPDX id per array entry, comma- or newline-separated
  // (the inline and the one-per-line forms). The array's closing
  // bracket is the LAST ']' of the body — everything after it is
  // ignored, and an entry that still contains ']' (a quoted id with a
  // bracket inside) is refused: the read never guesses a malformed
  // array into a policy.
  const closer = body.lastIndexOf(']')
  if (closer === -1) throw new InputError('deny.toml: the [licenses] allow array is not closed')
  const entries = []
  for (const rawEntry of body.slice(0, closer).split(/[,\n]/)) {
    const entry = rawEntry.trim()
    if (entry === '') continue
    const quoted = entry.match(/^(['"])(.*)\1$/)
    if (quoted === null) {
      throw new InputError(`deny.toml: ${JSON.stringify(entry)} is not a quoted license id`)
    }
    const id = quoted[2].trim()
    if (id !== '') entries.push(id)
  }
  return parseAllowList(entries.join('\n'))
}

/**
 * The Rust-side slash normalization (cargo-deny's observed semantics):
 * "/" separates alternatives exactly like OR. SPDX ids contain no "/",
 * so the rewrite cannot split an id. Applied to JUDGING only — the
 * displayed row keeps the declared expression verbatim.
 */
export function normalizeRustExpression(expression) {
  return expression.replace(/\s*\/\s*/g, ' OR ')
}

/** Code-unit order, the reportKey sort's shape (check.mjs): the same
 * row set on every machine and locale. */
function compareRows(a, b) {
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * The Rust inventory: rows and policy violations for the packages
 * reachable from the workspace members over shipped (normal or build)
 * resolve edges — dev-only packages never reach the binary. A resolve
 * edge without dep_kinds is refused: the generator will not guess
 * whether an edge is dev. A package without a license expression is
 * refused (cargo-deny can pass one from its LICENSE file; the display
 * has nothing to show and the policy nothing to judge — the loud miss).
 */
export function collectRust(metadata, allow) {
  if (!isPlainObject(metadata)) throw new InputError('cargo metadata is not a JSON object')
  if (!Array.isArray(metadata.packages) || metadata.packages.length === 0) {
    throw new InputError('cargo metadata lists no packages')
  }
  if (!Array.isArray(metadata.workspace_members) || metadata.workspace_members.length === 0) {
    throw new InputError('cargo metadata lists no workspace members')
  }
  const resolve = metadata.resolve
  if (!isPlainObject(resolve) || !Array.isArray(resolve.nodes)) {
    throw new InputError('cargo metadata carries no resolve graph')
  }
  const byId = new Map()
  for (const packageEntry of metadata.packages) {
    if (
      !isPlainObject(packageEntry) ||
      typeof packageEntry.id !== 'string' ||
      typeof packageEntry.name !== 'string' ||
      typeof packageEntry.version !== 'string'
    ) {
      throw new InputError('a package entry lacks id/name/version')
    }
    byId.set(packageEntry.id, packageEntry)
  }
  const members = new Set()
  for (const id of metadata.workspace_members) {
    if (typeof id !== 'string' || !byId.has(id)) {
      throw new InputError(`workspace member ${JSON.stringify(id)} has no package entry`)
    }
    members.add(id)
  }
  const nodes = new Map()
  for (const node of resolve.nodes) {
    if (!isPlainObject(node) || typeof node.id !== 'string' || !Array.isArray(node.deps)) {
      throw new InputError('a resolve node lacks id/deps')
    }
    nodes.set(node.id, node)
  }
  const shipped = new Set()
  const queue = [...members]
  while (queue.length > 0) {
    const id = queue.pop()
    if (shipped.has(id)) continue
    shipped.add(id)
    const node = nodes.get(id)
    if (node === undefined) throw new InputError(`no resolve node for ${JSON.stringify(id)}`)
    for (const dep of node.deps) {
      if (!isPlainObject(dep) || typeof dep.pkg !== 'string') {
        throw new InputError(`a resolve edge of ${JSON.stringify(id)} carries no package id`)
      }
      if (!Array.isArray(dep.dep_kinds) || dep.dep_kinds.length === 0) {
        throw new InputError(`edge to ${dep.pkg}: no dep_kinds (dev or shipped is unknowable)`)
      }
      for (const kind of dep.dep_kinds) {
        if (
          !isPlainObject(kind) ||
          (kind.kind !== null && kind.kind !== 'dev' && kind.kind !== 'build')
        ) {
          throw new InputError(
            `edge to ${dep.pkg}: unknown dep kind ${JSON.stringify(kind?.kind ?? null)}`,
          )
        }
      }
      // kind null is cargo metadata's normal dependency; dev edges are
      // the only ones the shipped set does not follow.
      const isShippedEdge = dep.dep_kinds.some((kind) => kind.kind !== 'dev')
      if (isShippedEdge && !shipped.has(dep.pkg)) queue.push(dep.pkg)
    }
  }
  const rows = []
  const violations = []
  for (const id of shipped) {
    if (members.has(id)) continue
    const packageEntry = byId.get(id)
    if (packageEntry === undefined)
      throw new InputError(`no package entry for ${JSON.stringify(id)}`)
    const license = packageEntry.license
    if (typeof license !== 'string' || license.length === 0) {
      throw new InputError(`${packageEntry.name}@${packageEntry.version}: no license expression`)
    }
    rows.push(`${packageEntry.name} ${packageEntry.version}${ROW_SEPARATOR}${license}`)
    if (!isAllowed(normalizeRustExpression(license), allow)) {
      violations.push({ name: packageEntry.name, version: packageEntry.version, license })
    }
  }
  return { rows, violations }
}

/**
 * The npm inventory: rows and policy violations over a
 * `pnpm licenses list --json` inventory. checkInventory does the
 * judging (and refuses the shapes it cannot read); the rows are the
 * formatting of what it already validated.
 */
export function collectNpm(inventory, allow) {
  const { violations } = checkInventory(inventory, allow)
  const rows = []
  for (const [license, entries] of Object.entries(inventory)) {
    for (const entry of entries) {
      for (const version of entry.versions) {
        rows.push(`${entry.name} ${version}${ROW_SEPARATOR}${license}`)
      }
    }
  }
  return {
    rows,
    violations: violations.map((pkg) => ({
      name: pkg.name,
      version: pkg.versions.join(', '),
      license: pkg.license,
    })),
  }
}

/**
 * Build the resource from the two inventories and the two policy sets:
 * every shipped dependency as a row, sorted (code-unit order) and
 * deduplicated, with the policy violations named. An inventory pair
 * that lists no dependency at all is refused (exit 2), never an empty
 * resource.
 */
export function buildResource(metadata, inventory, denyAllow, npmAllow) {
  const rust = collectRust(metadata, denyAllow)
  const npm = collectNpm(inventory, npmAllow)
  const sorted = [...rust.rows, ...npm.rows].sort(compareRows)
  const rows = sorted.filter((row, index) => index === 0 || row !== sorted[index - 1])
  if (rows.length === 0) throw new InputError('the inventories list no shipped dependencies')
  // Violations are deduplicated the same way: two package ids with one
  // name@version and license (registry and git) are one report line.
  const seen = new Set()
  const violations = []
  for (const pkg of [...rust.violations, ...npm.violations]) {
    const key = `${pkg.name}@${pkg.version} ${pkg.license}`
    if (seen.has(key)) continue
    seen.add(key)
    violations.push(pkg)
  }
  return { rows, violations }
}

/** The resource's canonical serialization: deterministic bytes, the
 * committed file's exact form (machine-written; excluded from Prettier). */
export function serializeResource(rows) {
  return `${JSON.stringify(rows, null, 2)}\n`
}

function printViolations(violations) {
  console.error(`licenses: ${violations.length} dependency license(s) outside the policy:`)
  for (const pkg of violations) {
    console.error(`  ${pkg.name}@${pkg.version}: ${JSON.stringify(pkg.license)}`)
  }
  console.error(
    'Add the license to deny.toml [licenses] allow (Rust) or allow-list.txt (npm) with the reason, or drop the package.',
  )
}

function usage() {
  console.error(
    'usage: generate.mjs --write|--check <cargo-metadata.json> <pnpm-licenses.json> [--out <file>]',
  )
  console.error('  --write  regenerate the resource (default target: the committed JSON)')
  console.error(
    '  --check  compare the committed JSON against the fresh output (CI freshness gate)',
  )
}

function main(argv) {
  let mode = ''
  let outFile = RESOURCE_FILE
  const files = []
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--write' || arg === '--check') {
      if (mode !== '') {
        usage()
        console.error(`licenses: ${arg} after --${mode}`)
        return 2
      }
      mode = arg.slice(2)
    } else if (arg === '--out') {
      const value = argv[index + 1]
      if (value === undefined) {
        usage()
        console.error('licenses: --out needs a file path')
        return 2
      }
      outFile = value
      index += 1
    } else {
      files.push(arg)
    }
  }
  if (mode === '' || files.length !== 2) {
    usage()
    return 2
  }
  let denyAllow
  let npmAllow
  try {
    denyAllow = parseDenyTomlAllow(readFileSync(DENY_TOML_FILE, 'utf8'))
    npmAllow = parseAllowList(readFileSync(ALLOW_LIST_FILE, 'utf8'))
  } catch (error) {
    console.error(`licenses: policy carriers: ${error.message}`)
    return 2
  }
  let metadata
  let inventory
  try {
    metadata = JSON.parse(readFileSync(files[0], 'utf8'))
    inventory = JSON.parse(readFileSync(files[1], 'utf8'))
  } catch (error) {
    console.error(`licenses: inventories: ${error.message}`)
    return 2
  }
  let result
  try {
    result = buildResource(metadata, inventory, denyAllow, npmAllow)
  } catch (error) {
    if (!(error instanceof InputError)) throw error
    console.error(`licenses: inventories: ${error.message}`)
    return 2
  }
  const generated = serializeResource(result.rows)
  if (result.violations.length > 0) {
    printViolations(result.violations)
    return 1
  }
  if (mode === 'write') {
    writeFileSync(outFile, generated)
    console.log(`licenses: policy green, ${result.rows.length} rows written to ${outFile}`)
    return 0
  }
  let committed
  try {
    committed = readFileSync(outFile, 'utf8')
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      console.error(`licenses: resource ${outFile}: ${error.message}`)
      return 2
    }
    console.error(
      `licenses: the committed resource ${outFile} is missing — regenerate with --write`,
    )
    return 1
  }
  if (committed !== generated) {
    console.error(`licenses: the committed resource ${outFile} is stale — regenerate with --write`)
    return 1
  }
  console.log(
    `licenses: policy green, the committed resource ${outFile} matches (${result.rows.length} rows)`,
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
