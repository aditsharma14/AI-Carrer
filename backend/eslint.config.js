// Backend lint (DEBT-01). Plain CommonJS JavaScript, so no parser plugin: ESLint's own
// recommended rules, plus two that catch real mistakes in this codebase's shape:
//   no-unused-vars  dead imports and variables (a leading _ marks a deliberate non-use)
//   no-shadow       an inner variable hiding an outer one, which has caused wrong-variable bugs
// CI fails on any error (npm run lint).
const js = require('@eslint/js');
const globals = require('globals');

const UNUSED = { args: 'after-used', argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'all', caughtErrorsIgnorePattern: '^_', ignoreRestSiblings: true };

module.exports = [
  { ignores: ['node_modules/**', 'coverage/**', '.stryker-tmp/**', 'reports/**'] },
  {
    files: ['**/*.js'],
    ...js.configs.recommended,
    languageOptions: { ecmaVersion: 2023, sourceType: 'commonjs', globals: { ...globals.node } },
    rules: {
      ...js.configs.recommended.rules,
      'no-unused-vars': ['error', UNUSED],
      'no-shadow': ['error', { builtinGlobals: false, hoist: 'functions' }],
    },
  },
  {
    // Tests are ES modules run by vitest, and use its globals when not imported.
    files: ['test/**/*.js', 'vitest*.mjs', '**/*.mjs'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: { ...globals.node, ...globals.vitest } },
  },
];
