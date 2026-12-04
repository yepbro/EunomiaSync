// Unit tests for the dependency-licenses resource generator. Zero
// dependencies on purpose — the generator has none either: `node --test`
// runs them, in CI (lint job) and locally (DECISIONS.md D-481; the D-184
// posture). The oracles are hand-written expected literals derived from
// the fixtures (never the generator's own output), the real policy
// carriers (deny.toml, allow-list.txt — including the "same order, keep
// the two lists in step" claim allow-list.txt's header makes), and real
// CLI exit codes through spawnSync.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { InputError, isAllowed, parseAllowList } from './check.mjs'
import {
  buildResource,
  collectNpm,
  collectRust,
  normalizeRustExpression,
  parseDenyTomlAllow,
  serializeResource,
} from './generate.mjs'

const script = fileURLToPath(new URL('./generate.mjs', import.meta.url))
const realDenyToml = readFileSync(new URL('../../../deny.toml', import.meta.url), 'utf8')
const realAllowList = readFileSync(new URL('./allow-list.txt', import.meta.url), 'utf8')

/** deny.toml fixture: the repo file's shape — comments, a trailing
 * comment inside the array, other tables after it. */
const DENY_TOML = `# fixture
[licenses]
allow = [
  "MIT",
  "Apache-2.0", # a trailing comment
  "BSD-2-Clause",
]

[bans]
multiple-versions = "warn"
`
const DENY_ALLOW = new Set(['MIT', 'Apache-2.0', 'BSD-2-Clause'])
const NPM_ALLOW = new Set(['MIT', 'Apache-2.0', 'BSD-2-Clause'])

/** cargo metadata fixture: one member, four shipped deps (normal, build,
 * dev-then-normal, plain), one dev-only pair, one duplicate-row package
 * (two ids, same row). Package order is deliberately unsorted. */
function cargoFixture({ libbLicense = 'MIT/Apache-2.0' } = {}) {
  return {
    packages: [
      { id: 'd:liba', name: 'liba', version: '2.0.0', license: 'MIT OR Apache-2.0' },
      { id: 'd:devdeep', name: 'devdeep', version: '0.9.0', license: 'MIT' },
      { id: 'd:libb', name: 'libb', version: '1.5.0', license: libbLicense },
      { id: 'g:libb', name: 'libb', version: '1.5.0', license: libbLicense },
      { id: 'm:root', name: 'member-root', version: '1.0.0', license: 'MIT OR Apache-2.0' },
      { id: 'd:devtool', name: 'devtool', version: '3.1.0', license: 'MIT' },
      { id: 'd:bothlib', name: 'bothlib', version: '1.0.0', license: 'Apache-2.0 OR MIT' },
      { id: 'd:shared', name: 'shared', version: '1.2.0', license: 'Apache-2.0' },
    ],
    workspace_members: ['m:root'],
    resolve: {
      nodes: [
        {
          id: 'm:root',
          deps: [
            { pkg: 'd:liba', dep_kinds: [{ kind: null }] },
            { pkg: 'd:libb', dep_kinds: [{ kind: 'build' }] },
            { pkg: 'd:devtool', dep_kinds: [{ kind: 'dev' }] },
            { pkg: 'd:bothlib', dep_kinds: [{ kind: 'dev' }] },
          ],
        },
        {
          id: 'd:liba',
          deps: [
            { pkg: 'd:shared', dep_kinds: [{ kind: null }] },
            { pkg: 'd:bothlib', dep_kinds: [{ kind: null }] },
            { pkg: 'g:libb', dep_kinds: [{ kind: null }] },
          ],
        },
        { id: 'd:libb', deps: [] },
        { id: 'g:libb', deps: [] },
        { id: 'd:devtool', deps: [{ pkg: 'd:devdeep', dep_kinds: [{ kind: null }] }] },
        { id: 'd:devdeep', deps: [] },
        { id: 'd:bothlib', deps: [] },
        { id: 'd:shared', deps: [] },
      ],
    },
  }
}

/** npm inventory fixture: three groups, one package with two versions
 * listed in reverse order (the sort's job), one group per license. */
const NPM_INVENTORY = {
  MIT: [{ name: 'alpha', versions: ['1.0.0'], paths: [] }],
  'Apache-2.0 OR MIT': [{ name: 'beta', versions: ['2.0.0'], paths: [] }],
  'BSD-2-Clause': [{ name: 'gamma', versions: ['1.1.0', '1.0.0'], paths: [] }],
}

/** The expected resource over the two fixtures, written by hand from
 * them: dev-only and member packages out, one row per name+version,
 * duplicate rows collapsed, code-unit order. */
const EXPECTED_ROWS = [
  'alpha 1.0.0 — MIT',
  'beta 2.0.0 — Apache-2.0 OR MIT',
  'bothlib 1.0.0 — Apache-2.0 OR MIT',
  'gamma 1.0.0 — BSD-2-Clause',
  'gamma 1.1.0 — BSD-2-Clause',
  'liba 2.0.0 — MIT OR Apache-2.0',
  'libb 1.5.0 — MIT/Apache-2.0',
  'shared 1.2.0 — Apache-2.0',
]
const EXPECTED_RESOURCE = `${JSON.stringify(EXPECTED_ROWS, null, 2)}\n`

function run(args) {
  const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })
  assert.equal(result.error, undefined, `the generator did not run: ${result.error}`)
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

/** Write the fixture inventories into a scratch dir the test removes
 * afterwards; returns the paths for a CLI spawn. */
function stageFixtures(t, { libbLicense } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'licenses-generate-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const cargo = join(dir, 'cargo.json')
  const npm = join(dir, 'npm.json')
  writeFileSync(
    cargo,
    JSON.stringify(cargoFixture(libbLicense === undefined ? {} : { libbLicense })),
  )
  writeFileSync(npm, JSON.stringify(NPM_INVENTORY))
  return { dir, cargo, npm }
}

test('parseDenyTomlAllow: the [licenses] allow array; other keys and tables ignored', () => {
  const allow = parseDenyTomlAllow(DENY_TOML)
  assert.deepEqual([...allow].sort(), [...DENY_ALLOW].sort())
  // A second key inside [licenses] is skipped, not fatal.
  const withKey = DENY_TOML.replace('[bans]', 'confidence-threshold = 0.93\n\n[bans]')
  assert.deepEqual([...parseDenyTomlAllow(withKey)].sort(), [...DENY_ALLOW].sort())
})

test('parseDenyTomlAllow: the inline, one-line array form', () => {
  const inline = '[licenses]\nallow = ["MIT", "Apache-2.0"]\n'
  assert.deepEqual([...parseDenyTomlAllow(inline)].sort(), ['Apache-2.0', 'MIT'])
})

test('parseDenyTomlAllow: refuse the shapes it cannot read (fail closed)', () => {
  for (const bad of [
    '# no licenses table at all\n[bans]\nmultiple-versions = "warn"\n', // no [licenses]
    '[licenses]\nexclude = ["GPL-3.0"]\n', // no allow key
    '[licenses]\nallow = [\n  "MIT",\n', // unclosed array
    '[licenses]\nallow = [MIT]\n', // unquoted entry
    '[licenses]\nallow = ["MIT"]\nallow = ["Apache-2.0"]\n', // a second allow key
    '[licenses]\nallow = ["MIT OR Apache-2.0"]\n', // an expression is not an entry
    '[licenses]\nallow = ["MIT]"]\n', // a ']' inside a quoted entry
    '[licenses]\nallow = ["MI]T"]\n', // ditto, mid-id
    '', // empty file
  ]) {
    assert.throws(() => parseDenyTomlAllow(bad), InputError, JSON.stringify(bad))
  }
})

test('parseDenyTomlAllow: the REAL deny.toml parses, and the npm allow-list stays its superset', () => {
  const denyAllow = parseDenyTomlAllow(realDenyToml)
  // deny.toml's entries read from the file itself (the parser's word is
  // not taken for them): twelve ids, WITH form included.
  assert.deepEqual([...denyAllow].sort(), [
    'Apache-2.0',
    'Apache-2.0 WITH LLVM-exception',
    'BSD-2-Clause',
    'BSD-3-Clause',
    'BSL-1.0',
    'CC0-1.0',
    'CDLA-Permissive-2.0',
    'ISC',
    'MIT',
    'MPL-2.0',
    'Unicode-3.0',
    'Zlib',
  ])
  // allow-list.txt's own header claim: deny.toml's [licenses] allow in
  // the same order, the two lists kept in step — every deny.toml entry
  // is an npm-allowed entry too.
  const npmAllow = parseAllowList(realAllowList)
  for (const license of denyAllow) {
    assert.equal(npmAllow.has(license), true, `${license} missing from allow-list.txt`)
  }
})

test('normalizeRustExpression: a slash separates alternatives exactly like OR', () => {
  assert.equal(normalizeRustExpression('Apache-2.0 / MIT'), 'Apache-2.0 OR MIT')
  assert.equal(normalizeRustExpression('MIT/Apache-2.0'), 'MIT OR Apache-2.0')
  const allow = new Set(['MIT'])
  assert.equal(isAllowed(normalizeRustExpression('Unlicense/MIT'), allow), true)
  assert.equal(isAllowed(normalizeRustExpression('BSD-3-Clause/MIT'), allow), true)
  // No allowed alternative: the slash form fails like its OR expansion.
  assert.equal(isAllowed(normalizeRustExpression('GPL-3.0/LGPL-2.1'), allow), false)
})

test('collectRust: shipped set = normal+build reachable from the members', () => {
  const { rows, violations } = collectRust(cargoFixture(), DENY_ALLOW)
  // Members and dev-only packages (devtool, devdeep) never appear; the
  // dev-edge package with a normal path (bothlib) does. collectRust's
  // contract is WHICH rows exist, one per shipped package (the two libb
  // ids both appear); the resource's dedupe and ORDER are
  // buildResource's contract.
  assert.deepEqual([...rows].sort(), [
    'bothlib 1.0.0 — Apache-2.0 OR MIT',
    'liba 2.0.0 — MIT OR Apache-2.0',
    'libb 1.5.0 — MIT/Apache-2.0',
    'libb 1.5.0 — MIT/Apache-2.0',
    'shared 1.2.0 — Apache-2.0',
  ])
  assert.deepEqual(violations, [])
})

test('collectRust: policy violations name the package; the resource collapses duplicates', () => {
  // Two libb ids carry the violating license: the collector reports
  // each shipped package, the built resource one report line.
  const { violations } = collectRust(cargoFixture({ libbLicense: 'GPL-3.0-only' }), DENY_ALLOW)
  assert.deepEqual(violations, [
    { name: 'libb', version: '1.5.0', license: 'GPL-3.0-only' },
    { name: 'libb', version: '1.5.0', license: 'GPL-3.0-only' },
  ])
  const resource = buildResource(
    cargoFixture({ libbLicense: 'GPL-3.0-only' }),
    NPM_INVENTORY,
    DENY_ALLOW,
    NPM_ALLOW,
  )
  assert.deepEqual(resource.violations, [
    { name: 'libb', version: '1.5.0', license: 'GPL-3.0-only' },
  ])
})

test('collectRust: refusals — unknown edges, licenseless packages, empty trees', () => {
  const noKinds = cargoFixture()
  delete noKinds.resolve.nodes[0].deps[0].dep_kinds
  const licenseless = cargoFixture()
  delete licenseless.packages[0].license
  const emptyResolve = cargoFixture()
  delete emptyResolve.resolve
  for (const [name, fixture] of [
    ['an edge without dep_kinds', noKinds],
    ['a reached package without a license', licenseless],
    ['metadata without a resolve graph', emptyResolve],
    ['metadata without packages', { packages: [], workspace_members: ['m:root'] }],
    ['metadata that is not an object', 'nope'],
  ]) {
    assert.throws(() => collectRust(fixture, DENY_ALLOW), InputError, name)
  }
})

test('collectNpm: one row per name+version; collection and judgment stay separate', () => {
  const { rows, violations } = collectNpm(NPM_INVENTORY, NPM_ALLOW)
  assert.deepEqual([...rows].sort(), [
    'alpha 1.0.0 — MIT',
    'beta 2.0.0 — Apache-2.0 OR MIT',
    'gamma 1.0.0 — BSD-2-Clause',
    'gamma 1.1.0 — BSD-2-Clause',
  ])
  assert.deepEqual(violations, [])
  // The rows are collected regardless of the verdict; the narrower
  // allow-list names every package outside it. 'Apache-2.0 OR MIT'
  // still passes it (OR: one allowed alternative is enough), exactly
  // the reading the checker gives deny.toml.
  const narrow = collectNpm(NPM_INVENTORY, new Set(['MIT']))
  assert.deepEqual([...narrow.rows].sort(), [...rows].sort())
  assert.deepEqual(narrow.violations, [
    { name: 'gamma', version: '1.1.0, 1.0.0', license: 'BSD-2-Clause' },
  ])
})

test('buildResource + serializeResource: the sorted, deduplicated, deterministic resource', () => {
  const first = buildResource(cargoFixture(), NPM_INVENTORY, DENY_ALLOW, NPM_ALLOW)
  assert.deepEqual(first.rows, EXPECTED_ROWS)
  assert.deepEqual(first.violations, [])
  assert.equal(serializeResource(first.rows), EXPECTED_RESOURCE)
  // Determinism, stated as permutation invariance: the same tree with
  // every input order permuted (packages reversed, every resolve edge
  // list reversed, the npm groups re-inserted in reverse) produces the
  // byte-identical resource — the output is the inventory's content,
  // never its order.
  const permuted = cargoFixture()
  permuted.packages.reverse()
  for (const node of permuted.resolve.nodes) node.deps.reverse()
  const npmPermuted = {}
  for (const license of Object.keys(NPM_INVENTORY).reverse())
    npmPermuted[license] = NPM_INVENTORY[license]
  const second = buildResource(permuted, npmPermuted, DENY_ALLOW, NPM_ALLOW)
  assert.equal(serializeResource(second.rows), EXPECTED_RESOURCE)
  assert.deepEqual(second.violations, [])
})

test('buildResource: a refused inventory pair never yields an empty resource', () => {
  const memberOnly = cargoFixture()
  memberOnly.resolve.nodes[0].deps = []
  // Both sides empty (Rust ships only its members, npm lists no
  // packages): the resource would be empty — refused.
  assert.throws(() => buildResource(memberOnly, {}, DENY_ALLOW, NPM_ALLOW), InputError)
  // The npm inventory alone is refused (checkInventory's own posture).
  assert.throws(() => buildResource(cargoFixture(), {}, DENY_ALLOW, NPM_ALLOW), InputError)
  // The cargo inventory alone is refused.
  assert.throws(
    () =>
      buildResource(
        { packages: [], workspace_members: ['m:root'] },
        NPM_INVENTORY,
        DENY_ALLOW,
        NPM_ALLOW,
      ),
    InputError,
  )
})

test('CLI: --write and --check against a scratch resource (real exit codes)', (t) => {
  const green = stageFixtures(t)
  const out = join(green.dir, 'out.json')
  const written = run(['--write', '--out', out, green.cargo, green.npm])
  assert.equal(written.status, 0, written.stderr)
  assert.equal(readFileSync(out, 'utf8'), EXPECTED_RESOURCE)
  assert.match(written.stdout, /policy green, 8 rows written/)
  // Fresh over the same inputs, matching the file just written.
  const match = run(['--check', '--out', out, green.cargo, green.npm])
  assert.equal(match.status, 0, match.stderr)
  assert.match(match.stdout, /matches \(8 rows\)/)
  // A doctored resource (one row dropped) is drift: exit 1.
  writeFileSync(out, EXPECTED_RESOURCE.replace('  "alpha 1.0.0 — MIT",\n', ''))
  const drift = run(['--check', '--out', out, green.cargo, green.npm])
  assert.equal(drift.status, 1, drift.stdout + drift.stderr)
  assert.match(drift.stderr, /is stale/)
  // A missing resource is drift too (the file is part of the repo).
  const missing = run(['--check', '--out', join(green.dir, 'nope.json'), green.cargo, green.npm])
  assert.equal(missing.status, 1, missing.stdout + missing.stderr)
  assert.match(missing.stderr, /is missing/)
})

test('CLI: violations exit 1 and never rewrite the resource', (t) => {
  const violating = stageFixtures(t, { libbLicense: 'GPL-3.0-only' })
  const out = join(violating.dir, 'out.json')
  const result = run(['--write', '--out', out, violating.cargo, violating.npm])
  assert.equal(result.status, 1, result.stdout)
  assert.match(result.stderr, /libb@1\.5\.0/)
  assert.match(result.stderr, /GPL-3\.0-only/)
  assert.equal(existsSync(out), false, 'a violating tree must not rewrite the resource')
})

test('CLI: usage and refused inputs exit 2', (t) => {
  const green = stageFixtures(t)
  const badJson = join(green.dir, 'bad.json')
  writeFileSync(badJson, '{not json')
  for (const [name, args] of [
    ['no mode', [green.cargo, green.npm]],
    ['two modes', ['--write', '--check', green.cargo, green.npm]],
    ['one inventory', ['--write', green.cargo]],
    ['three positionals', ['--write', green.cargo, green.npm, green.cargo]],
    ['an unknown flag becomes a third positional', ['--write', '--bogus', green.cargo, green.npm]],
    // --out as the LAST argument: no value follows it.
    ['--out without a value', ['--write', green.cargo, green.npm, '--out']],
    ['a missing inventory file', ['--write', join(green.dir, 'nope.json'), green.npm]],
    ['an inventory that is not JSON', ['--write', badJson, green.npm]],
  ]) {
    const result = run(args)
    assert.equal(result.status, 2, `${name}: ${result.stdout}${result.stderr}`)
  }
})
