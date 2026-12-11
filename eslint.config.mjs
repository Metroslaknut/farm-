import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      '**/coverage/**',
      '**/.expo/**',
      'apps/mobile/expo-env.d.ts',
      // Local agent worktrees: full copies of the repository (already in .gitignore and .prettierignore).
      '.claude/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    // Node scripts (deployment tooling, build steps) and server code.
    files: [
      'services/**/*.ts',
      'packages/config/**/*.ts',
      '**/*.config.{ts,mjs,js}',
      '**/scripts/**/*.mjs',
      'e2e/**/*.{ts,mjs}',
    ],
    languageOptions: { globals: globals.node },
  },
  {
    // The web host's Cloudflare Worker script (runs only for `/api/*`, see apps/web/wrangler.jsonc).
    files: ['apps/web/worker/**/*.mjs'],
    languageOptions: { globals: globals.serviceworker },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    files: ['apps/mobile/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  prettier,
);
