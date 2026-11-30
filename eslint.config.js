// ESLint flat config. Catches real mistakes (undefined names, unused code, unsafe patterns);
// formatting is left to .editorconfig so existing code keeps its style.
import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['dist/**', 'node_modules/**', 'lib/vendor/**', 'graft/**', 'research/**'] },
  js.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.webextensions },
    },
    rules: {
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true, varsIgnorePattern: '^_' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      eqeqeq: ['error', 'smart'],
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-script-url': 'error',
      'prefer-const': 'error',
      'no-var': 'error',
    },
  },
  {
    // Content scripts that are injected as classic scripts.
    files: ['content/**/*.js'],
    languageOptions: { sourceType: 'script' },
  },
  {
    files: ['tests/**', 'tools/**', '*.config.js'],
    languageOptions: { globals: { ...globals.node } },
  },
];
