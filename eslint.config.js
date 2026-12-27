import js from '@eslint/js'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/out/**',
      '**/.next/**',
      '**/dist/**',
      '**/.git/**',
      'tests/e2e/**',
      'scripts/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-explicit-any': 'warn',
    },
  },
  {
    // Server settings are read only through config() in api/src/config/.
    files: ['api/src/**/*.ts'],
    ignores: ['api/src/config/**', 'api/src/**/*.test.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        {
          object: 'process',
          property: 'env',
          message: 'Read settings through config() from api/src/config/index.ts.',
        },
      ],
    },
  },
  {
    // The marketing site's own scripts run in the browser.
    files: ['site/src/js/**/*.js'],
    languageOptions: {
      globals: Object.fromEntries(
        [
          'Audio',
          'cancelAnimationFrame',
          'clearInterval',
          'document',
          'File',
          'IntersectionObserver',
          'navigator',
          'requestAnimationFrame',
          'setInterval',
          'setTimeout',
          'URL',
          'window',
        ].map((name) => [name, 'readonly']),
      ),
    },
  },
  {
    // Site build scripts and tests run in Node.
    files: ['site/scripts/**/*.mjs'],
    languageOptions: {
      globals: Object.fromEntries(
        ['AbortSignal', 'Buffer', 'console', 'fetch', 'process', 'setTimeout', 'URL'].map(
          (name) => [name, 'readonly'],
        ),
      ),
    },
  },
)
