import js from '@eslint/js'
import { defineConfig, globalIgnores } from 'eslint/config'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'

const FORBIDDEN_MOCK_AND_FIXTURE_PATTERNS = [
  {
    group: ['@/api/mock', '@/api/mock/*', '**/api/mock', '**/api/mock/*', '**/mockEngine*', '**/mockData*'],
    message: 'The frontend mock engine was retired; use the live/mock backend API instead.',
  },
  {
    group: ['@/test/fixtures', '@/test/fixtures/*', '**/test/fixtures', '**/test/fixtures/*'],
    message: 'Production code must not import test fixtures.',
  },
]

const API_FORBIDDEN_COMPONENTS_PATTERN = {
  group: ['@/components', '@/components/*', '../components', '../components/*'],
  message: 'api/ modules must not import UI components.',
}

const API_FORBIDDEN_STORES_PATTERN = {
  group: ['@/stores', '@/stores/*', '../stores', '../stores/*'],
  message: 'api/ modules must not import UI stores (pass state or callbacks at call sites).',
}

const COMPONENTS_FORBIDDEN_API_PATTERN = {
  group: ['@/api', '@/api/*', '../api', '../api/*', '../../api', '../../api/*'],
  message: 'components/ must not import api/ directly; use @/hooks instead.',
}

const CANONICAL_HOOKS_PATHS = [
  {
    name: '@tanstack/react-query',
    importNames: ['useQuery', 'useMutation'],
    message: 'Use canonical query/mutation hooks from @/hooks instead of calling useQuery/useMutation directly.',
  },
  {
    name: '@/api/endpoints',
    importNames: ['api'],
    message: 'Use canonical hooks from @/hooks instead of importing api from @/api/endpoints.',
  },
]

export default defineConfig([
  globalIgnores(['dist', 'node_modules']),
  {
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
    ],
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    plugins: {
      'react-refresh': reactRefresh,
    },
    rules: {
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      complexity: ['error', 15],
    },
  },
  // Production files must never import retired mock modules or test fixtures.
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/test/**'],
    rules: {
      'no-restricted-imports': ['error', { patterns: FORBIDDEN_MOCK_AND_FIXTURE_PATTERNS }],
    },
  },
  // api/ layer boundary: forbid stores/ and components/ imports.
  {
    files: ['src/api/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...FORBIDDEN_MOCK_AND_FIXTURE_PATTERNS,
            API_FORBIDDEN_COMPONENTS_PATTERN,
            API_FORBIDDEN_STORES_PATTERN,
          ],
        },
      ],
    },
  },
  // Tracked legacy api -> stores crossings (ratcheted per-edge in architecture.test.ts).
  {
    files: ['src/api/client.ts', 'src/api/wsClient.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...FORBIDDEN_MOCK_AND_FIXTURE_PATTERNS,
            API_FORBIDDEN_COMPONENTS_PATTERN,
          ],
        },
      ],
    },
  },
  // components/ layer boundary: forbid api/ imports.
  {
    files: ['src/components/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...FORBIDDEN_MOCK_AND_FIXTURE_PATTERNS,
            COMPONENTS_FORBIDDEN_API_PATTERN,
          ],
        },
      ],
    },
  },
  // Tracked legacy components -> api crossings (ratcheted per-edge in architecture.test.ts).
  {
    files: ['src/components/auth/LoginGate.tsx', 'src/components/layout/AppShell.tsx'],
    rules: {
      'no-restricted-imports': ['error', { patterns: FORBIDDEN_MOCK_AND_FIXTURE_PATTERNS }],
    },
  },
  // TopHeader.tsx: tracked legacy wsClient import, but must use @/hooks for queries/mutations.
  {
    files: ['src/components/layout/TopHeader.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: CANONICAL_HOOKS_PATHS,
          patterns: FORBIDDEN_MOCK_AND_FIXTURE_PATTERNS,
        },
      ],
    },
  },
  // pages/ must use canonical hooks from @/hooks.
  {
    files: ['src/pages/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: CANONICAL_HOOKS_PATHS,
          patterns: FORBIDDEN_MOCK_AND_FIXTURE_PATTERNS,
        },
      ],
    },
  },
  // Tracked legacy complexity ceilings; new functions anywhere must obey complexity <= 15.
  { files: ['src/api/client.ts'], rules: { complexity: ['error', 32] } },
  { files: ['src/api/wsClient.ts'], rules: { complexity: ['error', 51] } },
  { files: ['src/components/deploy/SchemaForm.tsx'], rules: { complexity: ['error', 19] } },
  { files: ['src/components/deploy/schemaUtils.ts'], rules: { complexity: ['error', 31] } },
  { files: ['src/components/deploy/useDeployWorkflow.ts'], rules: { complexity: ['error', 17] } },
  { files: ['src/components/layout/TopHeader.tsx'], rules: { complexity: ['error', 27] } },
  { files: ['src/components/scheduler/ActiveTaskPanel.tsx'], rules: { complexity: ['error', 28] } },
  { files: ['src/pages/AnalyticsPage.tsx'], rules: { complexity: ['error', 27] } },
  { files: ['src/pages/DashboardPage.tsx'], rules: { complexity: ['error', 69] } },
  { files: ['src/pages/HistoryPage.tsx'], rules: { complexity: ['error', 19] } },
  { files: ['src/pages/SessionsPage.tsx'], rules: { complexity: ['error', 62] } },
  { files: ['src/pages/SettingsPage.tsx'], rules: { complexity: ['error', 34] } },
  { files: ['src/test/fixtures/apiFetchMock.ts'], rules: { complexity: ['error', 90] } },
])
