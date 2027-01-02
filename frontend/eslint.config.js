import fs from 'node:fs'
import js from '@eslint/js'
import { defineConfig, globalIgnores } from 'eslint/config'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import architectureBaseline from './architecture_baseline.json' with { type: 'json' }

const SHARED_COMPONENT_DIRS = new Set(['ui', 'shared'])
const COMPONENT_FEATURE_DIRS = fs
  .readdirSync(new URL('./src/components', import.meta.url), { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && !SHARED_COMPONENT_DIRS.has(entry.name))
  .map((entry) => entry.name)
  .sort()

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

const FORBIDDEN_LIB_PATTERN = makeLayerForbiddenPattern(
  'lib',
  'This layer must not import lib/.',
)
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
    importNames: ['useQuery', 'useMutation', 'useQueryClient'],
    message:
      'Use canonical query/mutation/cache hooks from @/hooks instead of calling useQuery/useMutation/useQueryClient directly.',
  },
  {
    name: '@/api/endpoints',
    importNames: ['api'],
    message: 'Use canonical hooks from @/hooks instead of importing api from @/api/endpoints.',
  },
]

function makeCrossFeatureComponentPatterns(currentDir) {
  return COMPONENT_FEATURE_DIRS.filter((otherDir) => otherDir !== currentDir).map((otherDir) => ({
    group: [
      `@/components/${otherDir}`,
      `@/components/${otherDir}/*`,
      `../${otherDir}`,
      `../${otherDir}/*`,
      `../../${otherDir}`,
      `../../${otherDir}/*`,
    ],
    message: `Components under components/${currentDir}/ must not import sibling feature components/${otherDir}/; promote shared primitives to @/components/shared or @/components/ui (or pure helpers to @/lib).`,
  }))
}

export default defineConfig([
  globalIgnores(['dist', 'node_modules']),
  {
    extends: [js.configs.recommended],
    files: ['**/*.{js,mjs}'],
    languageOptions: {
      ecmaVersion: 'latest',
      globals: globals.node,
    },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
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
  // types/ layer boundary: forbid all higher layers.
  {
    files: ['src/types/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...FORBIDDEN_MOCK_AND_FIXTURE_PATTERNS,
            FORBIDDEN_LIB_PATTERN,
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
  // components/ cross-feature boundary: forbid importing sibling feature directories outside ui/ and shared/.
  ...['ui', 'shared', ...COMPONENT_FEATURE_DIRS].map((dir) => ({
    files: [`src/components/${dir}/**/*.{ts,tsx}`],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: CANONICAL_HOOKS_PATHS,
          patterns: [
            ...FORBIDDEN_MOCK_AND_FIXTURE_PATTERNS,
            FORBIDDEN_API_PATTERN,
            FORBIDDEN_PAGES_PATTERN,
            ...makeCrossFeatureComponentPatterns(dir),
          ],
        },
      ],
    },
  })),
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
  // Production files must not exceed 400 lines (tracked legacy ceilings in architecture_baseline.json).
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/test/**', 'src/types/openapi.generated.ts'],
    rules: {
      'max-lines': ['error', 400],
    },
  },
  // Tracked legacy complexity ceilings; new functions anywhere must obey complexity <= 15.
  ...Object.entries(architectureBaseline.complexity).map(([file, max]) => ({
    files: [file],
    rules: { complexity: ['error', max] },
  })),
  // Tracked legacy file-size ceilings; new production files must obey max-lines <= 400.
  ...Object.entries(architectureBaseline.max_lines).map(([file, max]) => ({
    files: [file],
    rules: { 'max-lines': ['error', max] },
  })),
])
