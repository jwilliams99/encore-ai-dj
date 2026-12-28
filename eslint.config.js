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
    // Workspace boundaries: the browser app consumes shared contracts and calls
    // the API over HTTP; it never imports API code (and so never its secrets).
    files: ['ui/**/*.{ts,tsx,js,mjs}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/api/src/**', '@encore/api', '@encore/api/*'],
              message: 'The UI talks to the API over HTTP only.',
            },
          ],
        },
      ],
      // The UI is a static bundle: anything it reads from the environment ships
      // to every browser. Provider and OpenRouter secrets stay in the API.
      'no-restricted-properties': [
        'error',
        { object: 'process', property: 'env', message: 'The UI never reads the environment.' },
      ],
    },
  },
  {
    // Shared contracts depend on nothing else in the repository.
    files: ['shared/src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '**/api/**',
                '**/ui/**',
                '@encore/api',
                '@encore/api/*',
                '@encore/web',
                '@encore/web/*',
              ],
              message: 'shared holds contracts only; it imports neither the API nor the UI.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['api/src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/ui/app/**', '@encore/web', '@encore/web/*'],
              message: 'The API never imports browser code.',
            },
          ],
        },
      ],
    },
  },
  {
    // Parameterised queries only: a raw SQL fragment is a fixed string, with
    // any values passed as bindings (`db.raw('?? = ?', [column, value])`).
    // Migrations and test schema fixtures are exempt.
    files: ['api/src/**/*.ts'],
    ignores: ['api/src/db/migrations/**', 'api/src/**/*.test.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "CallExpression[callee.property.name=/^(raw|whereRaw|orWhereRaw|havingRaw|orHavingRaw|orderByRaw|groupByRaw|joinRaw|fromRaw|selectRaw)$/][arguments.0.type!='Literal']",
          message: 'Raw SQL must be a fixed string literal; pass values as bindings.',
        },
      ],
    },
  },
  {
    // Repository guards and hooks run in Node.
    files: ['tools/**/*.mjs'],
    languageOptions: {
      globals: Object.fromEntries(['console', 'process'].map((name) => [name, 'readonly'])),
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
