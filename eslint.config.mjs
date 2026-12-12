import { defineConfig } from 'eslint/config';
import js from '@eslint/js';
import globals from 'globals';

/**
 * ESLint flat config.
 *
 * Correctness rules come from `@eslint/js` recommended. The extra rules enforce
 * conventions CLAUDE.md already states. Formatting is left to Prettier
 * (`.prettierrc`), so no stylistic rules are enabled here.
 */
export default defineConfig([
  {
    // .claude/ is local and gitignored (working notes and scripts), never part of the project.
    ignores: ['coverage/**', 'node_modules/**', 'saves/**', '.claude/**']
  },
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs'
    },
    rules: {
      // CLAUDE.md: strict equality only.
      eqeqeq: ['error', 'always'],
      // CLAUDE.md: const for immutable, let for mutable, never var.
      'no-var': 'error',
      'prefer-const': 'error',
      // CLAUDE.md: arrow functions for anonymous functions and callbacks.
      'prefer-arrow-callback': 'error',
      // Unused catch bindings are allowed (`catch (error)` is the house style), and so are
      // arguments prefixed with `_`, for callbacks and mocks that must match a signature.
      'no-unused-vars': ['error', { caughtErrors: 'none', argsIgnorePattern: '^_' }]
    }
  },
  {
    // Main process, shared helpers, and tooling run in Node.
    files: ['main.js', 'src/**/*.js', 'scripts/**/*.js', 'shared/**/*.js', 'jest.config.js', 'jest.setup.js', 'app/preload.js'],
    languageOptions: {
      globals: { ...globals.node }
    }
  },
  {
    // Renderer modules run in the browser. They guard `module.exports` so Jest can load
    // them, and use the d3 bundle loaded by the page.
    files: ['app/**/*.js'],
    ignores: ['app/preload.js'],
    languageOptions: {
      globals: { ...globals.browser, ...globals.commonjs, d3: 'readonly' }
    }
  },
  {
    // app/testFixtures.js is shared jsdom test setup: it uses jest and Node's fs, never a page.
    files: ['**/*.test.js', 'jest.setup.js', 'app/testFixtures.js'],
    languageOptions: {
      globals: { ...globals.jest, ...globals.node }
    }
  },
  {
    // jest.setup.js runs in the jsdom project (app tests), so it sees browser globals.
    files: ['jest.setup.js'],
    languageOptions: {
      globals: { ...globals.browser }
    }
  },
  {
    files: ['**/*.mjs'],
    languageOptions: {
      sourceType: 'module'
    }
  }
]);
