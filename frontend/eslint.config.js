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

function makeLayerForbiddenPattern(layer, message) {
  return {
    group: [
      `@/${layer}`,
      `@/${layer}/*`,
      `../${layer}`,
      `../${layer}/*`,
      `../../${layer}`,
      `../../${layer}/*`,
      `../../../${layer}`,
      `../../../${layer}/*`,
    ],
    message,
  }
}

const FORBIDDEN_API_PATTERN = makeLayerForbiddenPattern(
  'api',
  'This layer must not import api/ directly; use @/hooks or pass callbacks instead.',
)
const FORBIDDEN_HOOKS_PATTERN = makeLayerForbiddenPattern(
  'hooks',
  'This layer must not import hooks/ (prevents layer inversion and api <-> hooks cycles).',
)
const FORBIDDEN_STORES_PATTERN = makeLayerForbiddenPattern(
  'stores',
  'This layer must not import stores/ directly (pass state or callbacks at call sites).',
)
const FORBIDDEN_COMPONENTS_PATTERN = makeLayerForbiddenPattern(
  'components',
  'This layer must not import UI components/.',
)
const FORBIDDEN_PAGES_PATTERN = makeLayerForbiddenPattern(
  'pages',
  'This layer must not import pages/.',
)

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
  // lib/ layer boundary: forbid stores/, api/, hooks/, components/, and pages/.
  {
    files: ['src/lib/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...FORBIDDEN_MOCK_AND_FIXTURE_PATTERNS,
            FORBIDDEN_STORES_PATTERN,
            FORBIDDEN_API_PATTERN,
            FORBIDDEN_HOOKS_PATTERN,
            FORBIDDEN_COMPONENTS_PATTERN,
            FORBIDDEN_PAGES_PATTERN,
          ],
        },
      ],
    },
  },
  // stores/ layer boundary: forbid api/, hooks/, components/, and pages/.
  {
    files: ['src/stores/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...FORBIDDEN_MOCK_AND_FIXTURE_PATTERNS,
            FORBIDDEN_API_PATTERN,
            FORBIDDEN_HOOKS_PATTERN,
            FORBIDDEN_COMPONENTS_PATTERN,
            FORBIDDEN_PAGES_PATTERN,
          ],
        },
      ],
    },
  },
  // api/ layer boundary: forbid hooks/, stores/, components/, and pages/.
  {
    files: ['src/api/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...FORBIDDEN_MOCK_AND_FIXTURE_PATTERNS,
            FORBIDDEN_HOOKS_PATTERN,
            FORBIDDEN_STORES_PATTERN,
            FORBIDDEN_COMPONENTS_PATTERN,
            FORBIDDEN_PAGES_PATTERN,
          ],
        },
      ],
    },
  },
  // hooks/ layer boundary: forbid components/ and pages/.
  {
    files: ['src/hooks/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...FORBIDDEN_MOCK_AND_FIXTURE_PATTERNS,
            FORBIDDEN_COMPONENTS_PATTERN,
            FORBIDDEN_PAGES_PATTERN,
          ],
        },
      ],
    },
  },
  // components/ layer boundary: forbid api/ and pages/, and enforce canonical @/hooks.
  {
    files: ['src/components/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: CANONICAL_HOOKS_PATHS,
          patterns: [
            ...FORBIDDEN_MOCK_AND_FIXTURE_PATTERNS,
            FORBIDDEN_API_PATTERN,
            FORBIDDEN_PAGES_PATTERN,
          ],
        },
      ],
    },
  },
  // pages/ layer boundary: forbid api/, and enforce canonical @/hooks.
  {
    files: ['src/pages/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: CANONICAL_HOOKS_PATHS,
          patterns: [
            ...FORBIDDEN_MOCK_AND_FIXTURE_PATTERNS,
            FORBIDDEN_API_PATTERN,
          ],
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
