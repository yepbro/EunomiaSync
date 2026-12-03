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
// any directory.
const testOnlyModules = ['mount-app', 'warn-filter']

// The dynamic-import half of the gate: no-restricted-imports hears only
// static import declarations (the rule visits no ImportExpression), so
// the dynamic `import()` spellings get their own no-restricted-syntax
// selector built from the same list (the T-510 round-1 review P2: a
// dynamic import of a TEST-ONLY module passed the static gate
// silently). The pattern tolerates a Vite query suffix (?raw et al);
// computed specifiers (import(variable)) are not statically gateable
// and stay outside the gate's reach.
const testOnlyDynamicImportSelector = `ImportExpression[source.value=/^(?:\\.{1,2}\\/|@\\/).*(?:\\/|^)(?:${testOnlyModules.join('|')})(?:\\.ts)?(?:\\?.*)?$/]`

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
    // P2). The names must be module-unique: the basename match is
    // tree-global, so a generic name (helpers, harness) would block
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
