import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import baselineRaw from '../../architecture_baseline.json?raw'

interface FrontendBaseline {
  api_to_stores_or_components: string[]
  components_to_api: string[]
  complexity: Record<string, number>
  max_lines: Record<string, number>
}

const DEFAULT_MAX_COMPLEXITY = 15
const DEFAULT_MAX_LINES = 400
const MAX_LINES_IGNORED_PRODUCTION_FILES = new Set(['types/openapi.generated.ts'])

interface ParsedImport {
  specifier: string
  namedBindings: string[]
  line: number
}

const LAYER_NAMES = new Set(['types', 'lib', 'stores', 'api', 'hooks', 'components', 'pages'])

const RAW_MODULES = import.meta.glob('/src/**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

function normalizeGlobKey(key: string): string {
  return key.replace(/^\/?src\//, '')
}

const SOURCE_FILES: Record<string, string> = Object.fromEntries(
  Object.entries(RAW_MODULES)
    .map(([k, v]) => [normalizeGlobKey(k), v] as const)
    .sort(([a], [b]) => a.localeCompare(b)),
)

const PRODUCTION_FILES: Record<string, string> = Object.fromEntries(
  Object.entries(SOURCE_FILES).filter(([rel]) => !rel.startsWith('test/')),
)

function getScriptKind(filePath: string): ts.ScriptKind {
  return filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
}

function getLayerOf(filePath: string): string | null {
  const slashIdx = filePath.indexOf('/')
  if (slashIdx === -1) return null
  const prefix = filePath.slice(0, slashIdx)
  return LAYER_NAMES.has(prefix) ? prefix : null
}

function parseImports(filePath: string, source: string): ParsedImport[] {
  const sf = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    getScriptKind(filePath),
  )
  const results: ParsedImport[] = []

  function lineOf(node: ts.Node): number {
    return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
  }

  function visit(node: ts.Node): void {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const namedBindings: string[] = []
      const clause = node.importClause
      if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const el of clause.namedBindings.elements) {
          namedBindings.push((el.propertyName ?? el.name).text)
        }
      }
      results.push({
        specifier: node.moduleSpecifier.text,
        namedBindings,
        line: lineOf(node),
      })
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      results.push({
        specifier: node.moduleSpecifier.text,
        namedBindings: [],
        line: lineOf(node),
      })
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length > 0 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      results.push({
        specifier: node.arguments[0].text,
        namedBindings: [],
        line: lineOf(node),
      })
    }
    ts.forEachChild(node, visit)
  }

  visit(sf)
  return results
}

function normalizePosixPath(parts: string[]): string {
  const stack: string[] = []
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') {
      stack.pop()
    } else {
      stack.push(part)
    }
  }
  return stack.join('/')
}

function resolveInternalImport(
  fromFile: string,
  specifier: string,
  knownFiles: Set<string>,
): string | null {
  let candidateBase: string | null = null
  if (specifier.startsWith('@/')) {
    candidateBase = specifier.slice(2)
  } else if (specifier.startsWith('.')) {
    const dir = fromFile.includes('/') ? fromFile.slice(0, fromFile.lastIndexOf('/')) : ''
    candidateBase = normalizePosixPath([...dir.split('/'), ...specifier.split('/')])
  }
  if (!candidateBase) return null

  const candidates = [
    candidateBase,
    `${candidateBase}.ts`,
    `${candidateBase}.tsx`,
    `${candidateBase}/index.ts`,
    `${candidateBase}/index.tsx`,
  ]
  for (const candidate of candidates) {
    if (knownFiles.has(candidate)) {
      return candidate
    }
  }
  return null
}

function buildImportGraph(files: Record<string, string>): Map<string, Set<string>> {
  const known = new Set(Object.keys(files))
  const graph = new Map<string, Set<string>>()
  for (const [rel, source] of Object.entries(files)) {
    const deps = new Set<string>()
    for (const imp of parseImports(rel, source)) {
      const resolved = resolveInternalImport(rel, imp.specifier, known)
      if (resolved && resolved !== rel) {
        deps.add(resolved)
      }
    }
    graph.set(rel, deps)
  }
  return graph
}

function findCycles(graph: Map<string, Set<string>>): string[][] {
  const state = new Map<string, number>() // 0/absent=unvisited, 1=visiting, 2=visited
  const stack: string[] = []
  const cycles: string[][] = []

  function dfs(node: string): void {
    state.set(node, 1)
    stack.push(node)
    const neighbors = [...(graph.get(node) ?? [])].sort()
    for (const neighbor of neighbors) {
      const neighborState = state.get(neighbor) ?? 0
      if (neighborState === 1) {
        const idx = stack.indexOf(neighbor)
        cycles.push([...stack.slice(idx), neighbor])
      } else if (neighborState === 0) {
        dfs(neighbor)
      }
    }
    stack.pop()
    state.set(node, 2)
  }

  for (const node of [...graph.keys()].sort()) {
    if ((state.get(node) ?? 0) === 0) {
      dfs(node)
    }
  }
  return cycles
}

function findLayerCycles(graph: Map<string, Set<string>>): string[][] {
  const layerGraph = new Map<string, Set<string>>()
  for (const [from, deps] of graph.entries()) {
    const fromLayer = getLayerOf(from)
    if (!fromLayer) continue
    let targets = layerGraph.get(fromLayer)
    if (!targets) {
      targets = new Set<string>()
      layerGraph.set(fromLayer, targets)
    }
    for (const to of deps) {
      const toLayer = getLayerOf(to)
      if (toLayer && toLayer !== fromLayer) {
        targets.add(toLayer)
      }
    }
  }
  return findCycles(layerGraph)
}

interface LayerCrossings {
  typesToForbidden: string[]
  apiToStoresOrComponents: string[]
  apiToForbidden: string[]
  hooksToForbidden: string[]
  storesToForbidden: string[]
  libToForbidden: string[]
  componentsToApi: string[]
  componentsToForbidden: string[]
  pagesToApi: string[]
}

const FORBIDDEN_TARGETS_BY_LAYER: Record<string, Set<string>> = {
  types: new Set(['lib', 'stores', 'api', 'hooks', 'components', 'pages']),
  api: new Set(['hooks', 'stores', 'components', 'pages']),
  hooks: new Set(['components', 'pages']),
  stores: new Set(['api', 'hooks', 'components', 'pages']),
  lib: new Set(['stores', 'api', 'hooks', 'components', 'pages']),
  components: new Set(['api', 'pages']),
  pages: new Set(['api']),
}

function findLayerCrossings(graph: Map<string, Set<string>>): LayerCrossings {
  const crossings: LayerCrossings = {
    typesToForbidden: [],
    apiToStoresOrComponents: [],
    apiToForbidden: [],
    hooksToForbidden: [],
    storesToForbidden: [],
    libToForbidden: [],
    componentsToApi: [],
    componentsToForbidden: [],
    pagesToApi: [],
  }
  const bucketByLayer: Record<string, string[]> = {
    types: crossings.typesToForbidden,
    api: crossings.apiToForbidden,
    hooks: crossings.hooksToForbidden,
    stores: crossings.storesToForbidden,
    lib: crossings.libToForbidden,
    components: crossings.componentsToForbidden,
    pages: crossings.pagesToApi,
  }

  for (const [from, deps] of [...graph.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const fromLayer = getLayerOf(from)
    if (!fromLayer) continue
    const forbidden = FORBIDDEN_TARGETS_BY_LAYER[fromLayer]
    for (const to of [...deps].sort()) {
      const toLayer = getLayerOf(to)
      if (!toLayer) continue
      const edge = `${from} -> ${to}`
      if (fromLayer === 'api' && (toLayer === 'stores' || toLayer === 'components')) {
        crossings.apiToStoresOrComponents.push(edge)
      }
      if (fromLayer === 'components' && toLayer === 'api') {
        crossings.componentsToApi.push(edge)
      }
      if (forbidden?.has(toLayer)) {
        bucketByLayer[fromLayer]?.push(edge)
      }
    }
  }

  return crossings
}

function checkEdgeRatchet(
  actualEdges: string[],
  baselineEdges: string[],
  ruleName: string,
): { newViolations: string[]; staleBaseline: string[] } {
  const actualSet = new Set(actualEdges)
  const baselineSet = new Set(baselineEdges)
  const newViolations = [...actualSet]
    .filter((edge) => !baselineSet.has(edge))
    .sort()
    .map((edge) => `[${ruleName}] forbidden new layer crossing: ${edge}`)
  const staleBaseline = [...baselineSet]
    .filter((edge) => !actualSet.has(edge))
    .sort()
    .map(
      (edge) =>
        `[${ruleName}] baseline entry '${edge}' was removed; tighten frontend/architecture_baseline.json.`,
    )
  return { newViolations, staleBaseline }
}

const SHARED_COMPONENT_DIRS = new Set(['ui', 'shared'])

function getComponentFeatureDir(filePath: string): string | null {
  if (!filePath.startsWith('components/')) return null
  const rest = filePath.slice('components/'.length)
  const slashIdx = rest.indexOf('/')
  if (slashIdx === -1) return null
  return rest.slice(0, slashIdx)
}

function findCrossFeatureComponentViolations(graph: Map<string, Set<string>>): string[] {
  const violations: string[] = []
  for (const [from, deps] of [...graph.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const fromFeature = getComponentFeatureDir(from)
    if (!fromFeature) continue
    for (const to of [...deps].sort()) {
      const toFeature = getComponentFeatureDir(to)
      if (!toFeature || toFeature === fromFeature || SHARED_COMPONENT_DIRS.has(toFeature)) {
        continue
      }
      violations.push(`${from} -> ${to}`)
    }
  }
  return violations
}

function findCanonicalHookViolations(files: Record<string, string>): string[] {
  const violations: string[] = []
  const known = new Set(Object.keys(files))

  for (const [rel, source] of Object.entries(files)) {
    const isGuarded = rel.startsWith('pages/') || rel.startsWith('components/')
    if (!isGuarded) continue

    for (const imp of parseImports(rel, source)) {
      if (imp.specifier === '@tanstack/react-query') {
        const forbidden = imp.namedBindings.filter(
          (b) => b === 'useQuery' || b === 'useMutation' || b === 'useQueryClient',
        )
        if (forbidden.length > 0) {
          violations.push(
            `${rel}:${imp.line} must not directly import ${forbidden.join(', ')} from @tanstack/react-query (use @/hooks instead)`,
          )
        }
      }
      const resolved = resolveInternalImport(rel, imp.specifier, known)
      if (
        (imp.specifier === '@/api/endpoints' || resolved === 'api/endpoints.ts') &&
        imp.namedBindings.includes('api')
      ) {
        violations.push(
          `${rel}:${imp.line} must not directly import 'api' from @/api/endpoints (use @/hooks instead)`,
        )
      }
    }
  }
  return violations
}

function findRawQueryKeyLiterals(filePath: string, source: string): string[] {
  const sf = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    getScriptKind(filePath),
  )
  const violations: string[] = []
  const queryMethods = new Set([
    'invalidateQueries',
    'setQueryData',
    'refetchQueries',
    'removeQueries',
    'cancelQueries',
  ])

  function lineOf(node: ts.Node): number {
    return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
  }

  function hasStringElement(arr: ts.ArrayLiteralExpression): boolean {
    return arr.elements.some((el) => ts.isStringLiteral(el) || ts.isNoSubstitutionTemplateLiteral(el))
  }

  function visit(node: ts.Node): void {
    if (
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'queryKey' &&
      ts.isArrayLiteralExpression(node.initializer) &&
      hasStringElement(node.initializer)
    ) {
      violations.push(
        `${filePath}:${lineOf(node)} uses raw string-array queryKey literal (use queryKeys or @/hooks/invalidation)`,
      )
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      queryMethods.has(node.expression.name.text) &&
      node.arguments.length > 0 &&
      ts.isArrayLiteralExpression(node.arguments[0]) &&
      hasStringElement(node.arguments[0])
    ) {
      violations.push(
        `${filePath}:${lineOf(node)} passes raw string-array queryKey to ${node.expression.name.text}() (use queryKeys)`,
      )
    }
    ts.forEachChild(node, visit)
  }

  visit(sf)
  return violations
}

function findAllRawQueryKeyLiterals(files: Record<string, string>): string[] {
  const violations: string[] = []
  for (const [rel, source] of Object.entries(files)) {
    violations.push(...findRawQueryKeyLiterals(rel, source))
  }
  return violations
}

const FORBIDDEN_MOCK_TOKENS = [
  ['api', 'mock'].join('/'),
  ['mock', 'Engine'].join(''),
  ['mock', 'Data'].join(''),
  ['IS', 'MOCK', 'MODE'].join('_'),
  ['VITE', 'USE', 'MOCK'].join('_'),
]

function findForbiddenMockReferences(files: Record<string, string>): string[] {
  const violations: string[] = []
  for (const [rel, source] of Object.entries(files)) {
    if (rel === 'test/architecture.test.ts') continue
    for (const token of FORBIDDEN_MOCK_TOKENS) {
      if (source.includes(token)) {
        violations.push(`${rel} contains retired mock token '${token}'`)
      }
    }
  }
  return violations
}

const LOGICAL_COMPLEXITY_OPERATORS = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
  ts.SyntaxKind.AmpersandAmpersandEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
])

function countFileLines(source: string): number {
  const lines = source.split(/\r\n|\r|\n/)
  if (lines.length > 1 && lines[lines.length - 1] === '') {
    lines.pop()
  }
  return lines.length
}

function isFunctionWithBody(node: ts.Node): boolean {
  return (
    (ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isGetAccessorDeclaration(node) ||
      ts.isSetAccessorDeclaration(node) ||
      ts.isConstructorDeclaration(node)) &&
    node.body !== undefined
  )
}

const BRANCHING_COMPLEXITY_KINDS = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.IfStatement,
  ts.SyntaxKind.ConditionalExpression,
  ts.SyntaxKind.ForStatement,
  ts.SyntaxKind.ForInStatement,
  ts.SyntaxKind.ForOfStatement,
  ts.SyntaxKind.WhileStatement,
  ts.SyntaxKind.DoStatement,
  ts.SyntaxKind.CatchClause,
  ts.SyntaxKind.CaseClause,
])

function addsComplexity(node: ts.Node): boolean {
  if (BRANCHING_COMPLEXITY_KINDS.has(node.kind)) return true
  if (ts.isBinaryExpression(node) && LOGICAL_COMPLEXITY_OPERATORS.has(node.operatorToken.kind)) {
    return true
  }
  if ((ts.isParameter(node) || ts.isBindingElement(node)) && node.initializer !== undefined) {
    return true
  }
  return (
    (ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node) ||
      ts.isCallExpression(node)) &&
    node.questionDotToken !== undefined
  )
}

function measureMaxFunctionComplexity(filePath: string, source: string): number {
  const sf = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    getScriptKind(filePath),
  )
  const stack: number[] = []
  let maxComplexity = 0

  function visit(node: ts.Node): void {
    const startsCodePath =
      isFunctionWithBody(node) ||
      ts.isClassStaticBlockDeclaration(node) ||
      (ts.isPropertyDeclaration(node) && node.initializer !== undefined)

    if (startsCodePath) {
      stack.push(1)
      ts.forEachChild(node, visit)
      const completed = stack.pop() ?? 0
      if (completed > maxComplexity) {
        maxComplexity = completed
      }
      return
    }

    if (stack.length > 0 && addsComplexity(node)) {
      stack[stack.length - 1] += 1
    }

    ts.forEachChild(node, visit)
  }

  visit(sf)
  return maxComplexity
}

function checkMetricRatchet(
  actualByFile: Record<string, number>,
  baselineByFile: Record<string, number>,
  defaultLimit: number,
  ruleName: string,
): { newViolations: string[]; staleBaseline: string[] } {
  const newViolations: string[] = []
  const staleBaseline: string[] = []

  for (const [file, actual] of Object.entries(actualByFile).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const ceiling = baselineByFile[file] ?? defaultLimit
    if (actual > ceiling) {
      newViolations.push(
        `[${ruleName}] ${file} has ${actual}, exceeding allowed ceiling ${ceiling}.`,
      )
    }
  }

  for (const [file, ceiling] of Object.entries(baselineByFile).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const actual = actualByFile[file]
    if (actual === undefined) {
      staleBaseline.push(
        `[${ruleName}] baseline entry '${file}' no longer exists; remove it from frontend/architecture_baseline.json.`,
      )
    } else if (ceiling <= defaultLimit) {
      staleBaseline.push(
        `[${ruleName}] baseline entry '${file}' (${ceiling}) is <= default limit ${defaultLimit}; remove it from frontend/architecture_baseline.json.`,
      )
    } else if (actual <= defaultLimit) {
      staleBaseline.push(
        `[${ruleName}] '${file}' improved to ${actual} (<= default limit ${defaultLimit}); remove it from frontend/architecture_baseline.json.`,
      )
    } else if (actual < ceiling) {
      staleBaseline.push(
        `[${ruleName}] '${file}' improved from ${ceiling} to ${actual}; tighten frontend/architecture_baseline.json.`,
      )
    }
  }

  return { newViolations, staleBaseline }
}

describe('Frontend architecture guardrails', () => {
  const baseline = JSON.parse(baselineRaw) as FrontendBaseline
  const prodGraph = buildImportGraph(PRODUCTION_FILES)

  it('discovers frontend production source files', () => {
    expect(Object.keys(PRODUCTION_FILES).length).toBeGreaterThan(20)
  })

  it('enforces acyclic file-level and layer-level imports across frontend/src/', () => {
    const fileCycles = findCycles(prodGraph)
    expect(
      fileCycles,
      `Circular frontend file imports detected: ${fileCycles.map((c) => c.join(' -> ')).join('; ')}`,
    ).toEqual([])

    const layerCycles = findLayerCycles(prodGraph)
    expect(
      layerCycles,
      `Circular frontend layer dependencies detected: ${layerCycles.map((c) => c.join(' -> ')).join('; ')}`,
    ).toEqual([])
  })

  it('enforces all unidirectional layer boundaries with empty ratcheted baseline', () => {
    const crossings = findLayerCrossings(prodGraph)

    const apiCheck = checkEdgeRatchet(
      crossings.apiToStoresOrComponents,
      baseline.api_to_stores_or_components,
      'api -> stores|components',
    )
    expect(apiCheck.newViolations).toEqual([])
    expect(apiCheck.staleBaseline).toEqual([])

    const compCheck = checkEdgeRatchet(
      crossings.componentsToApi,
      baseline.components_to_api,
      'components -> api',
    )
    expect(compCheck.newViolations).toEqual([])
    expect(compCheck.staleBaseline).toEqual([])

    expect(crossings.typesToForbidden).toEqual([])
    expect(crossings.apiToForbidden).toEqual([])
    expect(crossings.hooksToForbidden).toEqual([])
    expect(crossings.storesToForbidden).toEqual([])
    expect(crossings.libToForbidden).toEqual([])
    expect(crossings.componentsToForbidden).toEqual([])
    expect(crossings.pagesToApi).toEqual([])
  })

  it('forbids cross-feature component imports outside components/ui/ and components/shared/', () => {
    const violations = findCrossFeatureComponentViolations(prodGraph)
    expect(violations).toEqual([])
  })

  it('enforces canonical hook layer across all components/ and pages/', () => {
    const violations = findCanonicalHookViolations(PRODUCTION_FILES)
    expect(violations).toEqual([])
  })

  it('forbids raw string-array queryKey literals across all production files in frontend/src/', () => {
    const violations = findAllRawQueryKeyLiterals(PRODUCTION_FILES)
    expect(violations).toEqual([])
  })

  it('forbids re-introduction of retired frontend mock engine anywhere in frontend/src/', () => {
    const violations = findForbiddenMockReferences(SOURCE_FILES)
    expect(violations).toEqual([])
  })

  it('enforces downward ratchet for production file line counts (default <= 400)', () => {
    const actualLineCounts: Record<string, number> = {}
    for (const [rel, source] of Object.entries(PRODUCTION_FILES)) {
      if (MAX_LINES_IGNORED_PRODUCTION_FILES.has(rel)) continue
      actualLineCounts[`src/${rel}`] = countFileLines(source)
    }

    const result = checkMetricRatchet(
      actualLineCounts,
      baseline.max_lines,
      DEFAULT_MAX_LINES,
      'max-lines',
    )
    expect(result.newViolations).toEqual([])
    expect(result.staleBaseline).toEqual([])
  })

  it('enforces downward ratchet for function cyclomatic complexity (default <= 15)', () => {
    const actualComplexity: Record<string, number> = {}
    for (const [rel, source] of Object.entries(SOURCE_FILES)) {
      actualComplexity[`src/${rel}`] = measureMaxFunctionComplexity(rel, source)
    }

    const result = checkMetricRatchet(
      actualComplexity,
      baseline.complexity,
      DEFAULT_MAX_COMPLEXITY,
      'complexity',
    )
    expect(result.newViolations).toEqual([])
    expect(result.staleBaseline).toEqual([])
  })
})

describe('Frontend architecture guardrails — synthetic negative tests', () => {
  it('catches synthetic file-level import cycles', () => {
    const cyclic = new Map<string, Set<string>>([
      ['a.ts', new Set(['b.ts'])],
      ['b.ts', new Set(['c.ts'])],
      ['c.ts', new Set(['a.ts'])],
    ])
    expect(findCycles(cyclic)).toEqual([['a.ts', 'b.ts', 'c.ts', 'a.ts']])

    const acyclic = new Map<string, Set<string>>([
      ['a.ts', new Set(['b.ts'])],
      ['b.ts', new Set()],
    ])
    expect(findCycles(acyclic)).toEqual([])
  })

  it('catches synthetic layer-level cycles even when the file-level graph is acyclic', () => {
    const syntheticFiles: Record<string, string> = {
      'api/wsClient.ts': `import { invalidate } from '@/hooks/invalidation'\nexport { invalidate }\n`,
      'api/endpoints.ts': `export const queryKeys = { tasks: ['tasks'] }\n`,
      'hooks/invalidation.ts': `import { queryKeys } from '@/api/endpoints'\nexport const invalidate = () => queryKeys\n`,
    }
    const graph = buildImportGraph(syntheticFiles)
    expect(findCycles(graph)).toEqual([])
    expect(findLayerCycles(graph)).toEqual([['api', 'hooks', 'api']])

    const acyclicLayers = buildImportGraph({
      'api/endpoints.ts': `export const api = {}\n`,
      'hooks/useSystem.ts': `import { api } from '@/api/endpoints'\nexport { api }\n`,
    })
    expect(findLayerCycles(acyclicLayers)).toEqual([])
  })

  it('catches layer violations across every unidirectional boundary and stale baseline entries', () => {
    const syntheticFiles: Record<string, string> = {
      'types/badTypes.ts': [
        `import { cn } from '@/lib/utils'`,
        `import { useUiStore } from '@/stores/uiStore'`,
        `import { api } from '@/api/endpoints'`,
        `import { useHealth } from '@/hooks/useSystem'`,
        `import { Button } from '@/components/ui/Button'`,
        `import { SettingsPage } from '@/pages/SettingsPage'`,
        `export { cn, useUiStore, api, useHealth, Button, SettingsPage }`,
      ].join('\n'),
      'lib/utils.ts': `export const cn = () => ''\n`,
      'lib/badLib.ts': [
        `import { useUiStore } from '@/stores/uiStore'`,
        `import { api } from '@/api/endpoints'`,
        `import { useHealth } from '@/hooks/useSystem'`,
        `import { Button } from '@/components/ui/Button'`,
        `import { SettingsPage } from '@/pages/SettingsPage'`,
        `export { useUiStore, api, useHealth, Button, SettingsPage }`,
      ].join('\n'),
      'stores/badStore.ts': [
        `import { api } from '@/api/endpoints'`,
        `import { useHealth } from '@/hooks/useSystem'`,
        `import { Button } from '@/components/ui/Button'`,
        `import { SettingsPage } from '@/pages/SettingsPage'`,
        `export { api, useHealth, Button, SettingsPage }`,
      ].join('\n'),
      'api/badApi.ts': [
        `import { useHealth } from '@/hooks/useSystem'`,
        `import { useUiStore } from '@/stores/uiStore'`,
        `import { Button } from '@/components/ui/Button'`,
        `import { SettingsPage } from '@/pages/SettingsPage'`,
        `export { useHealth, useUiStore, Button, SettingsPage }`,
      ].join('\n'),
      'hooks/badHook.ts': [
        `import { Button } from '@/components/ui/Button'`,
        `import { SettingsPage } from '@/pages/SettingsPage'`,
        `export { Button, SettingsPage }`,
      ].join('\n'),
      'components/BadCard.tsx': [
        `import { api } from '@/api/endpoints'`,
        `import { SettingsPage } from '@/pages/SettingsPage'`,
        `export { api, SettingsPage }`,
      ].join('\n'),
      'pages/BadPage.tsx': `import { ApiError } from '@/api/client'\nexport { ApiError }\n`,
      'stores/uiStore.ts': `export const useUiStore = () => ({})\n`,
      'api/client.ts': `export class ApiError extends Error {}\n`,
      'api/endpoints.ts': `export const api = {}\n`,
      'hooks/useSystem.ts': `export const useHealth = () => ({})\n`,
      'components/ui/Button.tsx': `export const Button = () => null\n`,
      'pages/SettingsPage.tsx': `export const SettingsPage = () => null\n`,
    }

    const graph = buildImportGraph(syntheticFiles)
    const crossings = findLayerCrossings(graph)

    expect(crossings.typesToForbidden).toEqual([
      'types/badTypes.ts -> api/endpoints.ts',
      'types/badTypes.ts -> components/ui/Button.tsx',
      'types/badTypes.ts -> hooks/useSystem.ts',
      'types/badTypes.ts -> lib/utils.ts',
      'types/badTypes.ts -> pages/SettingsPage.tsx',
      'types/badTypes.ts -> stores/uiStore.ts',
    ])
    expect(crossings.libToForbidden).toEqual([
      'lib/badLib.ts -> api/endpoints.ts',
      'lib/badLib.ts -> components/ui/Button.tsx',
      'lib/badLib.ts -> hooks/useSystem.ts',
      'lib/badLib.ts -> pages/SettingsPage.tsx',
      'lib/badLib.ts -> stores/uiStore.ts',
    ])
    expect(crossings.storesToForbidden).toEqual([
      'stores/badStore.ts -> api/endpoints.ts',
      'stores/badStore.ts -> components/ui/Button.tsx',
      'stores/badStore.ts -> hooks/useSystem.ts',
      'stores/badStore.ts -> pages/SettingsPage.tsx',
    ])
    expect(crossings.apiToForbidden).toEqual([
      'api/badApi.ts -> components/ui/Button.tsx',
      'api/badApi.ts -> hooks/useSystem.ts',
      'api/badApi.ts -> pages/SettingsPage.tsx',
      'api/badApi.ts -> stores/uiStore.ts',
    ])
    expect(crossings.hooksToForbidden).toEqual([
      'hooks/badHook.ts -> components/ui/Button.tsx',
      'hooks/badHook.ts -> pages/SettingsPage.tsx',
    ])
    expect(crossings.componentsToForbidden).toEqual([
      'components/BadCard.tsx -> api/endpoints.ts',
      'components/BadCard.tsx -> pages/SettingsPage.tsx',
    ])
    expect(crossings.pagesToApi).toEqual(['pages/BadPage.tsx -> api/client.ts'])

    const ratchet = checkEdgeRatchet(
      crossings.componentsToApi,
      ['components/Fixed.tsx -> api/endpoints.ts'],
      'components -> api',
    )
    expect(ratchet.newViolations).toHaveLength(1)
    expect(ratchet.newViolations[0]).toContain('components/BadCard.tsx -> api/endpoints.ts')
    expect(ratchet.staleBaseline).toHaveLength(1)
    expect(ratchet.staleBaseline[0]).toContain('tighten frontend/architecture_baseline.json')
  })

  it('catches direct useQuery/useMutation/useQueryClient/api imports across all components/ and pages/', () => {
    const syntheticFiles: Record<string, string> = {
      'pages/BadPage.tsx': `import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'\nimport { api } from '@/api/endpoints'\nexport { useQuery, useMutation, useQueryClient, api }\n`,
      'components/layout/TopHeader.tsx': `import { useQueryClient } from '@tanstack/react-query'\nexport { useQueryClient }\n`,
      'components/dashboard/AnyWidget.tsx': `import { useMutation } from '@tanstack/react-query'\nimport { api } from '@/api/endpoints'\nexport { useMutation, api }\n`,
      'api/endpoints.ts': `export const api = {}\n`,
    }
    const violations = findCanonicalHookViolations(syntheticFiles)
    expect(violations).toHaveLength(5)
    expect(
      violations.some(
        (v) => v.includes('pages/BadPage.tsx') && v.includes('useQuery') && v.includes('useQueryClient'),
      ),
    ).toBe(true)
    expect(violations.some((v) => v.includes('pages/BadPage.tsx') && v.includes("import 'api'"))).toBe(true)
    expect(
      violations.some((v) => v.includes('components/layout/TopHeader.tsx') && v.includes('useQueryClient')),
    ).toBe(true)
    expect(violations.some((v) => v.includes('components/dashboard/AnyWidget.tsx') && v.includes('useMutation'))).toBe(true)
    expect(violations.some((v) => v.includes('components/dashboard/AnyWidget.tsx') && v.includes("import 'api'"))).toBe(true)
  })

  it('catches cross-feature component imports while allowing components/ui/ and components/shared/', () => {
    const syntheticFiles: Record<string, string> = {
      'components/settings/DefaultPolicyEditor.tsx': [
        `import { Button } from '@/components/ui/Button'`,
        `import { PolicyMaxWaitField } from '@/components/shared/PolicyNumericFields'`,
        `import { ActiveTaskPanel } from '@/components/scheduler/ActiveTaskPanel'`,
        `export { Button, PolicyMaxWaitField, ActiveTaskPanel }`,
      ].join('\n'),
      'components/dashboard/CurrentGpuStatusPanel.tsx': [
        `import { SessionActionToolbar } from '../sessions/SessionActionToolbar'`,
        `export { SessionActionToolbar }`,
      ].join('\n'),
      'components/ui/Button.tsx': `export const Button = () => null\n`,
      'components/shared/PolicyNumericFields.tsx': `export const PolicyMaxWaitField = () => null\n`,
      'components/scheduler/ActiveTaskPanel.tsx': `export const ActiveTaskPanel = () => null\n`,
      'components/sessions/SessionActionToolbar.tsx': `export const SessionActionToolbar = () => null\n`,
    }
    const graph = buildImportGraph(syntheticFiles)
    expect(findCrossFeatureComponentViolations(graph)).toEqual([
      'components/dashboard/CurrentGpuStatusPanel.tsx -> components/sessions/SessionActionToolbar.tsx',
      'components/settings/DefaultPolicyEditor.tsx -> components/scheduler/ActiveTaskPanel.tsx',
    ])
  })

  it('catches raw string-array queryKey literals across any production file', () => {
    const syntheticFiles: Record<string, string> = {
      'hooks/useBad.ts': `
        export function handle(qc: unknown) {
          ;(qc as { invalidateQueries: (o: unknown) => void }).invalidateQueries({ queryKey: ['tasks'] })
          ;(qc as { setQueryData: (k: unknown, v: unknown) => void }).setQueryData(['sessions', '1'], {})
        }
      `,
      'components/BadWidget.tsx': `
        export function reset(qc: unknown) {
          ;(qc as { refetchQueries: (o: unknown) => void }).refetchQueries({ queryKey: ['dashboard'] })
        }
      `,
    }
    const violations = findAllRawQueryKeyLiterals(syntheticFiles)
    expect(violations).toHaveLength(3)
    expect(violations[0]).toContain('hooks/useBad.ts')
    expect(violations[0]).toContain('raw string-array queryKey literal')
    expect(violations[1]).toContain('hooks/useBad.ts')
    expect(violations[1]).toContain('setQueryData()')
    expect(violations[2]).toContain('components/BadWidget.tsx')
  })

  it('catches retired mock engine references', () => {
    const badFiles: Record<string, string> = {
      'api/client.ts': `import { run } from '@/api/${'mock'}/${'mock' + 'Engine'}'\nexport const flag = import.meta.env.${'VITE_' + 'USE_MOCK'}\nexport { run }\n`,
    }
    const violations = findForbiddenMockReferences(badFiles)
    expect(violations.length).toBeGreaterThanOrEqual(3)
  })

  it('catches new production files exceeding 400 lines and stale max_lines baseline entries', () => {
    const oversizedSource = `${Array.from({ length: 401 }, (_, i) => `export const v${i} = ${i}`).join('\n')}\n`
    const normalSource = `${Array.from({ length: 350 }, (_, i) => `export const v${i} = ${i}`).join('\n')}\n`
    const legacyImprovedSource = `${Array.from({ length: 430 }, (_, i) => `export const v${i} = ${i}`).join('\n')}\n`

    expect(countFileLines(oversizedSource)).toBe(401)
    expect(countFileLines(normalSource)).toBe(350)

    const ratchet = checkMetricRatchet(
      {
        'src/components/NewOversized.tsx': countFileLines(oversizedSource),
        'src/pages/CleanedUpPage.tsx': countFileLines(normalSource),
        'src/pages/PartiallyImproved.tsx': countFileLines(legacyImprovedSource),
      },
      {
        'src/pages/CleanedUpPage.tsx': 520,
        'src/pages/PartiallyImproved.tsx': 460,
        'src/pages/DeletedLegacy.tsx': 450,
      },
      DEFAULT_MAX_LINES,
      'max-lines',
    )

    expect(ratchet.newViolations).toEqual([
      '[max-lines] src/components/NewOversized.tsx has 401, exceeding allowed ceiling 400.',
    ])
    expect(ratchet.staleBaseline).toHaveLength(3)
    expect(ratchet.staleBaseline[0]).toContain("src/pages/CleanedUpPage.tsx' improved to 350")
    expect(ratchet.staleBaseline[1]).toContain("src/pages/DeletedLegacy.tsx' no longer exists")
    expect(ratchet.staleBaseline[2]).toContain(
      "src/pages/PartiallyImproved.tsx' improved from 460 to 430",
    )
  })

  it('catches functions exceeding complexity 15 and stale complexity baseline entries', () => {
    const complexSource = `
      export function tooComplex(x: number, y: number = 1, obj?: { a?: () => number }) {
        let out = obj?.a?.() ?? y
        if (x === 1) out += 1
        if (x === 2) out += 2
        if (x === 3) out += 3
        if (x === 4) out += 4
        if (x === 5) out += 5
        if (x === 6) out += 6
        if (x === 7) out += 7
        if (x === 8) out += 8
        if (x === 9) out += 9
        if (x === 10) out += 10
        return x > 0 && y > 0 ? out : 0
      }
    `
    const simpleSource = `
      export function simple(a: boolean) {
        const inner = (b: boolean) => (b ? 1 : 0)
        return a ? inner(true) : 0
      }
    `

    const measuredComplex = measureMaxFunctionComplexity('pages/Complex.tsx', complexSource)
    const measuredSimple = measureMaxFunctionComplexity('pages/Simple.tsx', simpleSource)
    expect(measuredComplex).toBeGreaterThan(DEFAULT_MAX_COMPLEXITY)
    expect(measuredSimple).toBe(2)

    const ratchet = checkMetricRatchet(
      {
        'src/pages/Complex.tsx': measuredComplex,
        'src/pages/Simple.tsx': measuredSimple,
      },
      {
        'src/pages/Simple.tsx': 25,
      },
      DEFAULT_MAX_COMPLEXITY,
      'complexity',
    )

    expect(ratchet.newViolations).toEqual([
      `[complexity] src/pages/Complex.tsx has ${measuredComplex}, exceeding allowed ceiling 15.`,
    ])
    expect(ratchet.staleBaseline).toEqual([
      "[complexity] 'src/pages/Simple.tsx' improved to 2 (<= default limit 15); remove it from frontend/architecture_baseline.json.",
    ])
  })
})
