import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import baselineRaw from '../../architecture_baseline.json?raw'

interface FrontendBaseline {
  api_to_stores_or_components: string[]
  components_to_api: string[]
}

interface ParsedImport {
  specifier: string
  namedBindings: string[]
  line: number
}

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

function findLayerCrossings(graph: Map<string, Set<string>>): {
  apiToStoresOrComponents: string[]
  componentsToApi: string[]
} {
  const apiToStoresOrComponents: string[] = []
  const componentsToApi: string[] = []

  for (const [from, deps] of [...graph.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    for (const to of [...deps].sort()) {
      if (from.startsWith('api/') && (to.startsWith('stores/') || to.startsWith('components/'))) {
        apiToStoresOrComponents.push(`${from} -> ${to}`)
      }
      if (from.startsWith('components/') && to.startsWith('api/')) {
        componentsToApi.push(`${from} -> ${to}`)
      }
    }
  }

  return { apiToStoresOrComponents, componentsToApi }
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

function findCanonicalHookViolations(files: Record<string, string>): string[] {
  const violations: string[] = []
  const known = new Set(Object.keys(files))

  for (const [rel, source] of Object.entries(files)) {
    const isGuarded = rel.startsWith('pages/') || rel === 'components/layout/TopHeader.tsx'
    if (!isGuarded) continue

    for (const imp of parseImports(rel, source)) {
      if (imp.specifier === '@tanstack/react-query') {
        const forbidden = imp.namedBindings.filter((b) => b === 'useQuery' || b === 'useMutation')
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

describe('Frontend architecture guardrails', () => {
  const baseline = JSON.parse(baselineRaw) as FrontendBaseline
  const prodGraph = buildImportGraph(PRODUCTION_FILES)

  it('discovers frontend production source files', () => {
    expect(Object.keys(PRODUCTION_FILES).length).toBeGreaterThan(20)
  })

  it('enforces acyclic imports across frontend/src/', () => {
    const cycles = findCycles(prodGraph)
    expect(
      cycles,
      `Circular frontend imports detected: ${cycles.map((c) => c.join(' -> ')).join('; ')}`,
    ).toEqual([])
  })

  it('enforces api/ and components/ layer boundaries with ratcheting baseline', () => {
    const { apiToStoresOrComponents, componentsToApi } = findLayerCrossings(prodGraph)

    const apiCheck = checkEdgeRatchet(
      apiToStoresOrComponents,
      baseline.api_to_stores_or_components,
      'api -> stores|components',
    )
    expect(apiCheck.newViolations).toEqual([])
    expect(apiCheck.staleBaseline).toEqual([])

    const compCheck = checkEdgeRatchet(
      componentsToApi,
      baseline.components_to_api,
      'components -> api',
    )
    expect(compCheck.newViolations).toEqual([])
    expect(compCheck.staleBaseline).toEqual([])
  })

  it('enforces canonical hook layer in pages/ and TopHeader.tsx', () => {
    const violations = findCanonicalHookViolations(PRODUCTION_FILES)
    expect(violations).toEqual([])
  })

  it('forbids raw string-array queryKey literals in api/wsClient.ts', () => {
    const wsSource = PRODUCTION_FILES['api/wsClient.ts']
    expect(wsSource).toBeDefined()
    expect(findRawQueryKeyLiterals('api/wsClient.ts', wsSource)).toEqual([])
  })

  it('forbids re-introduction of retired frontend mock engine anywhere in frontend/src/', () => {
    const violations = findForbiddenMockReferences(SOURCE_FILES)
    expect(violations).toEqual([])
  })
})

describe('Frontend architecture guardrails — synthetic negative tests', () => {
  it('catches synthetic import cycles', () => {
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

  it('catches new layer violations and stale baseline entries', () => {
    const syntheticFiles: Record<string, string> = {
      'api/newClient.ts': `import { useUiStore } from '@/stores/uiStore'\nimport { Button } from '@/components/ui/Button'\nexport { useUiStore, Button }\n`,
      'components/NewCard.tsx': `import { api } from '@/api/endpoints'\nexport { api }\n`,
      'stores/uiStore.ts': `export const useUiStore = () => ({})\n`,
      'components/ui/Button.tsx': `export const Button = () => null\n`,
      'api/endpoints.ts': `export const api = {}\n`,
    }
    const graph = buildImportGraph(syntheticFiles)
    const crossings = findLayerCrossings(graph)
    expect(crossings.apiToStoresOrComponents).toEqual([
      'api/newClient.ts -> components/ui/Button.tsx',
      'api/newClient.ts -> stores/uiStore.ts',
    ])
    expect(crossings.componentsToApi).toEqual(['components/NewCard.tsx -> api/endpoints.ts'])

    const ratchet = checkEdgeRatchet(
      crossings.componentsToApi,
      ['components/Fixed.tsx -> api/endpoints.ts'],
      'components -> api',
    )
    expect(ratchet.newViolations).toHaveLength(1)
    expect(ratchet.newViolations[0]).toContain('components/NewCard.tsx -> api/endpoints.ts')
    expect(ratchet.staleBaseline).toHaveLength(1)
    expect(ratchet.staleBaseline[0]).toContain('tighten frontend/architecture_baseline.json')
  })

  it('catches direct useQuery/useMutation/api imports in pages/ and TopHeader.tsx', () => {
    const syntheticFiles: Record<string, string> = {
      'pages/BadPage.tsx': `import { useQuery, useMutation } from '@tanstack/react-query'\nimport { api } from '@/api/endpoints'\nexport { useQuery, useMutation, api }\n`,
      'components/layout/TopHeader.tsx': `import { useQuery } from '@tanstack/react-query'\nexport { useQuery }\n`,
      'api/endpoints.ts': `export const api = {}\n`,
    }
    const violations = findCanonicalHookViolations(syntheticFiles)
    expect(violations).toHaveLength(3)
    expect(violations[0]).toContain('pages/BadPage.tsx')
    expect(violations[1]).toContain("import 'api'")
    expect(violations[2]).toContain('components/layout/TopHeader.tsx')
  })

  it('catches raw string-array queryKey literals in wsClient.ts', () => {
    const badWs = `
      export function handle(qc: any) {
        qc.invalidateQueries({ queryKey: ['tasks'] })
        qc.setQueryData(['sessions', '1'], {})
      }
    `
    const violations = findRawQueryKeyLiterals('api/wsClient.ts', badWs)
    expect(violations).toHaveLength(2)
    expect(violations[0]).toContain('raw string-array queryKey literal')
    expect(violations[1]).toContain('setQueryData()')
  })

  it('catches retired mock engine references', () => {
    const badFiles: Record<string, string> = {
      'api/client.ts': `import { run } from '@/api/${'mock'}/${'mock' + 'Engine'}'\nexport const flag = import.meta.env.${'VITE_' + 'USE_MOCK'}\nexport { run }\n`,
    }
    const violations = findForbiddenMockReferences(badFiles)
    expect(violations.length).toBeGreaterThanOrEqual(3)
  })
})
