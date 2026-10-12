// Flat ESLint config (docs/07-File-Structure §4 rule 5).
//
// Before this file existed `pnpm turbo run lint` failed repo-wide with
// "ESLint couldn't find a configuration file" — CI step 2 of 4 never ran, and
// `apps/mobile` had no lint script at all so it escaped every gate.
//
// The rules that matter for correctness (not style) are enabled as errors;
// stylistic noise stays off so the gate is actionable.

import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  {
    // Build output and generated artifacts are not linted.
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      '**/.expo/**',
      '**/.turbo/**',
      '**/coverage/**',
      'packages/shared/src/i18n/generated.ts',
      'packages/db/drizzle/**',
    ],
  },

  js.configs.recommended,
  ...tseslint.configs.recommended,

  {
    // Type-aware linting on the packages where it pays for itself. Kept off for
    // the whole repo to stay fast; typecheck already runs in CI as a gate.
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
    },
    rules: {
      // ── Correctness (errors) ────────────────────────────────────────────
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          // Type re-exports (`export type { X }` / `import type { Y }`) are
          // part of the barrel-file contract for packages/shared and
          // packages/db, not dead code.
          ignoreRestSiblings: true,
          caughtErrors: 'none',
        },
      ],
      // `import type` is erased at compile time, so requiring it is a
      // type-only concern that `tsc` already enforces under
      // `verbatimModuleSyntax`-style settings.
      '@typescript-eslint/no-require-imports': 'off',
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-non-null-assertion': 'off',
      'no-console': 'off',

      // Empty catch/blocks are a deliberate idiom in this codebase: they mean
      // "best-effort, degrade gracefully" (FR-1.2 fetcher ladder, offline
      // fallback, optional native modules). Forcing a comment inside every one
      // would add noise without adding safety.
      'no-empty': ['error', { allowEmptyCatch: true }],
      // Combining marks inside character classes appear in the locale regexes
      // (matching Indic/Arabic script with combining vowels) — intentional.
      'no-misleading-character-class': 'off',
    },
  },

  // Config files run in Node/Metro contexts where `module`/`require` are real.
  {
    files: ['**/*.js', '**/*.cjs', '**/*.mjs', '**/babel.config.js', '**/metro.config.js', '**/tailwind.config.js', '**/app.config.ts'],
    rules: {
      'no-undef': 'off',
      '@typescript-eslint/no-require-imports': 'off',
    },
  },

  // Translation-generation scripts are Node ESM/CJS utilities.
  {
    files: ['packages/db/seed/scripts/**/*'],
    rules: {
      'no-undef': 'off',
      '@typescript-eslint/no-require-imports': 'off',
    },
  },

  // `@ts-ignore` is banned in favour of `@ts-expect-error` so a stale
  // suppression fails loudly.
  {
    rules: {
      '@typescript-eslint/ban-ts-comment': ['error', { 'ts-ignore': true, 'ts-expect-error': 'allow-with-description' }],
    },
  },

  // Barrel / type-only re-export modules legitimately carry "unused" names.
  {
    files: [
      'packages/shared/src/index.ts',
      'packages/shared/src/types/*.ts',
      'packages/shared/src/utils/index.ts',
      'packages/db/src/index.ts',
      'packages/db/src/schema/index.ts',
      'packages/ai/src/index.ts',
      'packages/ai/src/prompts/index.ts',
      'packages/ai/src/evals/index.ts',
      '**/*.d.ts',
    ],
    rules: {
      '@typescript-eslint/no-unused-vars': 'off',
    },
  },

  // Node-only CommonJS interop in tooling scripts is legitimate.
  {
    files: ['**/*.cjs', 'scripts/**/*.{ts,mjs}', '**/vitest.config.ts', '**/drizzle.config.ts'],
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
      'no-undef': 'off',
    },
  },

  // React hooks rules — the exhaustive-deps check is the one that caught real
  // stale-closure bugs in the Partner session loops.
  {
    files: ['apps/mobile/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },

  // Mobile must never import server-only packages (AGENTS.md rule 5).
  {
    files: ['apps/mobile/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@choply/db', '@choply/db/*', '@choply/ai', '@choply/ai/*'],
              message: 'Mobile must not import @choply/db or @choply/ai (server-only). Use @choply/shared.',
            },
          ],
        },
      ],
    },
  },

  // Tests are allowed to poke at internals and use loose typing.
  {
    files: ['**/__tests__/**/*.{ts,tsx}', '**/*.test.ts', '**/*.suite.test.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-require-imports': 'off',
      'no-restricted-imports': 'off',
      // Test doubles (`async (args) => …`) legitimately ignore parameters they
      // do not assert on.
      '@typescript-eslint/no-unused-vars': [
        'error',
        { args: 'none', varsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true },
      ],
    },
  },
);