// ESLint flat config. The Fluister rules (eslint-rules/index.mjs) enforce SPEC §2.4, §2.8, §3.2, §5.1, §5.7 and §8.2;
// test-support/lint-rules.test.ts proves each one with a fixture file.
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import fluister from './eslint-rules/index.mjs';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/release/**',
      'coverage/**',
      'test-results/**',
      'playwright-report/**',
      'blob-report/**',
      // Deliberately broken files; lint-rules.test.ts lints them under the paths they name.
      'test-support/lint-fixtures/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node, ...globals.browser },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: { fluister },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      eqeqeq: ['error', 'always'],
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'fluister/import-boundaries': 'error',
      'fluister/no-network-imports': 'error',
      'fluister/no-crash-reporter': 'error',
      'fluister/no-hex-colours': 'error',
      'fluister/no-jsx-string-literals': 'error',
      'fluister/no-focused-tests': 'error',
    },
  },
  {
    // Rule §2.1: nothing reaches the console from app code; logging goes through the Logger (S4).
    files: ['packages/*/src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}', '**/*.e2e.ts'],
    rules: { 'no-console': 'error' },
  },
  {
    // The rule definitions themselves name what they ban.
    files: ['eslint-rules/**'],
    rules: { 'fluister/no-crash-reporter': 'off' },
  },
  {
    files: ['**/*.cjs'],
    languageOptions: { sourceType: 'commonjs' },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
);
