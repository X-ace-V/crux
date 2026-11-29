import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    rules: {
      // ── React Compiler readiness ──
      // eslint-plugin-react-hooks v7 folds the React Compiler rules into its
      // recommended preset. They flag working, non-compiler-optimized patterns,
      // not runtime bugs — off until/unless we adopt the React Compiler.
      'react-hooks/set-state-in-effect': 'off',
      'react-hooks/refs': 'off',
      'react-hooks/immutability': 'off',
      'react-hooks/purity': 'off',
      'react-hooks/static-components': 'off',
      'react-hooks/preserve-manual-memoization': 'off',
      // Advisory dep checks — noisy here and managed manually; rules-of-hooks
      // below stays on as the real hook-ordering safety net. Flip to 'warn' for
      // visibility.
      'react-hooks/exhaustive-deps': 'off',

      // ── Style/strictness, not correctness ──
      '@typescript-eslint/no-explicit-any': 'off',
      'react-refresh/only-export-components': 'off',

      // ── Kept on, scoped to the intentional patterns this codebase uses ──
      '@typescript-eslint/no-unused-vars': ['error', {
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^_',
        caughtErrorsIgnorePattern: '^_',
        ignoreRestSiblings: true,
      }],
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
])
