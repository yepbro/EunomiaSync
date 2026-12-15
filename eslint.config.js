import js from '@eslint/js'
import eslintConfigPrettier from 'eslint-config-prettier'
import globals from 'globals'
import pluginVue from 'eslint-plugin-vue'
import tseslint from 'typescript-eslint'
import noRawUiText from './src/i18n/no-raw-ui-text.ts'

// The UI-020 gate: no user-visible raw text in Vue templates — every UI
// string goes through a vue-i18n key. The rule is written in-repo
// (eslint-plugin-vue has no no-raw-text rule; the @intlify plugin would be
// a new dependency outside the task's allow-list) and pinned by
// src/i18n/no-raw-ui-text.spec.ts. Imported with an explicit .ts
// extension: ESLint loads this config with Node, whose type stripping
// (enabled by default since Node 22.18) resolves it at lint time — CI's
// `node-version: 22` floats to a current 22.x, and vue-tsc checks the
// rule file itself (it is under src/); this config file belongs to no
// tsconfig project, so its import is unchecked wiring, which is fine.
const eunomiaPlugin = { rules: { 'no-raw-ui-text': noRawUiText } }

// T-510 (D-450): the TEST-ONLY modules — production code (src/** files
// that are neither *.spec.ts nor test setups) must not import them.
// Adding a TEST-ONLY module means adding its basename here: the gate
// below matches import specifiers on the basename (gitignore-style,
// bare and .ts-suffixed forms), so one entry covers the module from
// any directory. The list enumerates every TEST-ONLY module in the
// tree: the header-comment modules beside their specs (mount-app,
// warn-filter) plus every helper under src/test/ (rust-source, the
// vitest setup vue-warn-gate; T-751).
const testOnlyModules = ['mount-app', 'rust-source', 'vue-warn-gate', 'warn-filter']

// The dynamic-import half of the gate: no-restricted-imports hears only
// static import declarations (the rule visits no ImportExpression), so
// the dynamic `import()` spellings get their own no-restricted-syntax
// selector built from the same list (the T-510 round-1 review P2: a
// dynamic import of a TEST-ONLY module passed the static gate
// silently). The pattern matches the module's basename preceded by a
// slash or at the specifier's start, tolerating a Vite query suffix
// (?raw et al). The T-514 probe found the earlier `.*(?:\/|^)` shape
// blind to one-dot spellings (`../mount-app`, `./mount-app`): the
// mid-pattern `^` only matches at index 0, so the shape demanded a
// slash BETWEEN the leading dots and the basename — the `^(?:.*\/)?`
// form matches the basename after any path or bare. Computed
// specifiers (import(variable)) are not statically gateable and stay
// outside the gate's reach.
const testOnlyDynamicImportSelector = `ImportExpression[source.value=/^(?:.*\\/)?(?:${testOnlyModules.join('|')})(?:\\.ts)?(?:\\?.*)?$/]`

export default tseslint.config(
  {
    ignores: [
      'dist',
      'node_modules',
      'coverage',
      'playwright-report',
      'test-results',
      // Owner-local tooling (gitignored): commands/, scripts/ and the
      // agent's own scratch files are not project source, and a `*.cjs`
      // smoke script under it once failed the commit gate (T-323's
      // first attempt; T-339).
      '.opencode',
      'src-tauri',
      'src/bindings.ts',
      // Cargo workspace target directory (root-level, holds build scripts output)
      'target',
      // Frozen visual reference (docs/prototype): byte-identical mock-up,
      // never edited, its demo JS is not ported — never linted.
      'docs/prototype',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...pluginVue.configs['flat/recommended'],
  {
    files: ['**/*.{js,mjs,ts,vue}'],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
  },
  {
    files: ['**/*.vue'],
    languageOptions: {
      parserOptions: {
        parser: tseslint.parser,
      },
    },
  },
  {
    // Ambient module shims in declaration files legitimately use `{}`/`any`.
    files: ['**/*.d.ts'],
    rules: {
      '@typescript-eslint/no-empty-object-type': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
  {
    // Test harnesses are not shipped components: a spec may hold several
    // defineComponent harnesses (an actions provider plus store-projected
    // props, which global.provide cannot express), so the
    // one-component-per-file production convention does not govern specs.
    files: ['**/*.spec.ts'],
    rules: {
      'vue/one-component-per-file': 'off',
    },
  },
  {
    // T-476: the camelCase prop form (contextKey="…") is valid Vue but
    // escapes the i18n scan's regex — the blind spot T-441 recorded.
    // The tree is kebab-case-clean (the rule fires nowhere today), so
    // the raise costs nothing and gates the form at the root: template
    // attributes are kebab-case, or the lint gate refuses.
    files: ['**/*.vue'],
    rules: {
      'vue/attribute-hyphenation': 'error',
    },
  },
  {
    // T-510 (D-450): the TEST-ONLY module policy is mechanical. The
    // modules named in testOnlyModules carry header comments promising
    // that production code never imports them; this gate makes the
    // promise lint-checkable — the comment-only policy let a production
    // import pass silently (the T-498 round-1 P3-3, declined then, taken
    // now). Production contexts are src/** files that are neither specs
    // nor test setups: the project convention is that test-only code
    // lives in *.spec.ts files or under src/test/ (the vitest setup
    // tree) — anything else under src/** counts as production. The tree
    // has no production importer today, so the gate fires nowhere — the
    // raise costs nothing (the T-476 precedent). Two rules cover the two
    // import forms: no-restricted-imports for static import declarations
    // (gitignore-style match on the bare and .ts-suffixed basename), and
    // no-restricted-syntax below for dynamic import() (the T-510 review
    // P2). The list enumerates all TEST-ONLY modules: the tree's
    // src/test/*.ts helpers without a .spec suffix (rust-source,
    // vue-warn-gate — T-751) and the header-comment modules beside
    // their specs. The names must be module-unique: the basename match
    // is tree-global, so a generic name (helpers, harness) would block
    // every unrelated import carrying that segment — grep the tree
    // before adding one.
    name: 'eunomia/test-only-modules',
    files: ['src/**/*.{js,mjs,ts,vue}'],
    ignores: ['src/**/*.spec.ts', 'src/test/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: testOnlyModules.flatMap((moduleName) => [moduleName, `${moduleName}.ts`]),
              message:
                '— a TEST-ONLY module: production code (src/** outside *.spec.ts and test setups) must not import it; see the module header and the eslint.config.js TEST-ONLY gate (D-450, T-510).',
            },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: testOnlyDynamicImportSelector,
          message:
            'dynamic import() of a TEST-ONLY module is likewise banned: production code (src/** outside *.spec.ts and test setups) must not load it at runtime; see the module header and the eslint.config.js TEST-ONLY gate (D-450, T-510).',
        },
      ],
    },
  },
  {
    // T-514 (D-464): the .vue layer joins the D-435 fire-and-forget
    // seam — a call-form `void promise(...)` discard in a production
    // .vue file is a lint error. The bare discard sent a contract-bug
    // rejection into an unhandled rejection with no single point to
    // evolve; every migrated site goes through `fireAndForget`
    // (src/lib/fire-and-forget.ts), and a NEW bare discard fails here.
    // Scope: src/**/*.vue minus src/dev/** (the DEV-gated showcase
    // tree, D-435's recorded exclusion). The exception class (D-435):
    // a site with its OWN failure disposition keeps its explicit
    // `.catch`, justified in the site's comment — the gate cannot
    // hear the difference, so such a site carries an eslint-disable
    // line pointing at the justification. Selector form mirrors the
    // D-435 call-form census oracle (plain and optional-chain calls;
    // `void` parses as a `UnaryExpression[operator='void']`, not a
    // Babel-style VoidExpression); a non-call `void x` (the
    // never-guard idiom) is not a discard and stays outside the gate.
    // Scope limits verified by probe: flat config takes each rule's
    // options from the LAST matching block (this one for .vue files),
    // so the T-510 dynamic-import selector is RE-DECLARED here —
    // without it .vue files would silently lose that half of the
    // TEST-ONLY gate (the static no-restricted-imports half keeps
    // working: no later block defines that rule). The core
    // no-restricted-syntax never traverses templateBody (the vue
    // parser supplies no visitorKeys; only vue rules walk templates
    // via defineTemplateBodyVisitor), so the gate covers <script>
    // blocks only — a template-position discard stays a review
    // finding, and the line-shaped census oracle still sees template
    // text. This gate's config block itself is pinned now:
    // src/eslint-config.spec.ts asserts the block's name property line
    // and its scope (files 'src/**/*.vue', ignores 'src/dev/**' —
    // membership: patterns may join freely). It is one of the repo's
    // two eslint-config specs — the other,
    // src/i18n/no-raw-ui-text.spec.ts, pins the eunomia/no-raw-ui-text
    // wiring. The gate's rule SHAPE — the selectors — keeps its
    // recorded mutation probe as its oracle (D-450's posture).
    name: 'eunomia/vue-void-discard',
    files: ['src/**/*.vue'],
    ignores: ['src/dev/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "UnaryExpression[operator='void'] > CallExpression",
          message:
            '— a call-form `void` discard: a fire-and-forget promise goes through fireAndForget() (src/lib/fire-and-forget.ts) so a contract-bug rejection reaches the one seam instead of straggling as an unhandled rejection; a site with its own failure disposition keeps its explicit .catch with the justification in the site comment (D-435, D-464, T-514).',
        },
        {
          selector: "UnaryExpression[operator='void'] > ChainExpression > CallExpression",
          message:
            '— a call-form `void` discard (optional chain): a fire-and-forget promise goes through fireAndForget() (src/lib/fire-and-forget.ts) so a contract-bug rejection reaches the one seam; a site with its own failure disposition keeps its explicit .catch with the justification in the site comment (D-435, D-464, T-514).',
        },
        {
          selector: testOnlyDynamicImportSelector,
          message:
            'dynamic import() of a TEST-ONLY module is likewise banned: production code (src/** outside *.spec.ts and test setups) must not load it at runtime; see the module header and the eslint.config.js TEST-ONLY gate (D-450, T-510).',
        },
      ],
    },
  },
  {
    // UI-020: templates carry no user-visible raw text — vue-i18n keys only.
    files: ['**/*.vue'],
    name: 'eunomia/i18n',
    plugins: { eunomia: eunomiaPlugin },
    rules: {
      'eunomia/no-raw-ui-text': 'error',
    },
  },
  eslintConfigPrettier,
)
