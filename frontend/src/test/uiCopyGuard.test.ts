import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const PAGE_FILES = import.meta.glob<string>('../pages/*.tsx', {
  query: '?raw',
  import: 'default',
  eager: true,
})

const COMPONENT_FILES = import.meta.glob<string>('../components/**/*.tsx', {
  query: '?raw',
  import: 'default',
  eager: true,
})

const USER_FACING_PROPS = new Set([
  'title',
  'description',
  'label',
  'placeholder',
  'warningNote',
  'confirmLabel',
  'cancelLabel',
  'emptyText',
  'subtext',
  'aria-label',
  'message',
])

const IGNORED_CALL_NAMES = new Set(['cn', 'clsx', 'navigate', 'setSearchParams'])

const COMPARISON_OPERATORS = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
])

interface CopyRule {
  id: string
  pattern: RegExp
  reason: string
}

const FORBIDDEN_COPY_RULES: CopyRule[] = [
  {
    id: 'rest-api-path',
    pattern: /\/api\/v1\//,
    reason: 'Do not expose raw REST endpoint paths (/api/v1/...) in user-facing UI copy',
  },
  {
    id: 'idempotency-header',
    pattern: /Idempotency-Key/,
    reason: 'Do not expose HTTP header names (Idempotency-Key) in user-facing UI copy',
  },
  {
    id: 'group-by-param',
    pattern: /group_by=/,
    reason: 'Do not expose raw query parameters (group_by=...) in user-facing UI copy',
  },
  {
    id: 'http-method-template',
    pattern: /GET\s*\/\s*PUT/,
    reason: 'Do not expose HTTP method notation (GET / PUT) in user-facing UI copy',
  },
  {
    id: 'http-status-jargon',
    pattern: /HTTP\s+501/,
    reason: 'Do not expose raw HTTP status codes (HTTP 501) in user-facing UI copy',
  },
  {
    id: 'policy-null-literal',
    pattern: /policy:\s*null/,
    reason: 'Do not expose raw schema literals (policy: null) in user-facing UI copy',
  },
  {
    id: 'json-schema-spec',
    pattern: /JSON Schema 2020-12/,
    reason: 'Do not expose JSON Schema spec versions in user-facing UI copy',
  },
  {
    id: 'deployable-flag',
    pattern: /deployable=false|deployable\s*\/\s*can_save/,
    reason: 'Do not expose internal backend flags (deployable / can_save) in user-facing UI copy',
  },
  {
    id: 'simulation-only-flag',
    pattern: /simulation_only/,
    reason: 'Do not expose raw backend flag simulation_only in user-facing UI copy',
  },
  {
    id: 'ownership-filter',
    pattern: /ownership=pilot/,
    reason: 'Do not expose raw ownership=pilot syntax in user-facing UI copy',
  },
  {
    id: 'internal-type-name',
    pattern: /\bTemplateInput\b/,
    reason: 'Do not expose internal TypeScript type names (TemplateInput) in user-facing UI copy',
  },
  {
    id: 'pagination-jargon',
    pattern: /limit\/offset/,
    reason: 'Do not expose limit/offset pagination jargon in user-facing UI copy',
  },
  {
    id: 'snake-case-setting-keys',
    pattern:
      /\b(run_minutes|max_session_cu|reserve_cu|claim_minutes|max_sessions|max_concurrent_requests|release_on_deploy_failure)\b/,
    reason: 'Do not expose raw snake_case setting keys in user-facing UI copy',
  },
  {
    id: 'auth-transport-jargon',
    pattern: /HttpOnly|Bearer\s*Token|内存\s*Bearer/,
    reason: 'Do not expose HttpOnly Cookie or Bearer Token transport jargon in user-facing UI copy',
  },
  {
    id: 'backend-protocol-jargon',
    pattern: /非敏感标量参数|按事件键增量合并更新|预期文件（仅声明|本地回环服务（仅文本/,
    reason: 'Do not expose internal backend protocol or defensive schema phrasing in user-facing UI copy',
  },
]

interface CopyViolation {
  file: string
  line: number
  ruleId: string
  snippet: string
  reason: string
}

function getLineNumber(sourceFile: ts.SourceFile, node: ts.Node): number {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
}

function isInsideNestedJsx(node: ts.Node, stopAt: ts.Node): boolean {
  let current: ts.Node | undefined = node.parent
  while (current && current !== stopAt) {
    if (
      ts.isJsxElement(current) ||
      ts.isJsxSelfClosingElement(current) ||
      ts.isJsxFragment(current)
    ) {
      return true
    }
    current = current.parent
  }
  return false
}

function isJsxContainer(node: ts.Node): boolean {
  return (
    ts.isJsxElement(node) ||
    ts.isJsxSelfClosingElement(node) ||
    ts.isJsxFragment(node)
  )
}

function isStringTextToken(
  node: ts.Node,
): node is
  | ts.StringLiteral
  | ts.NoSubstitutionTemplateLiteral
  | ts.TemplateHead
  | ts.TemplateMiddle
  | ts.TemplateTail {
  return (
    ts.isStringLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    ts.isTemplateHead(node) ||
    ts.isTemplateMiddle(node) ||
    ts.isTemplateTail(node)
  )
}

function shouldSkipExpressionSubtree(node: ts.Node, rootExpr: ts.Node): boolean {
  if (node !== rootExpr && isJsxContainer(node)) return true
  if (ts.isBinaryExpression(node) && COMPARISON_OPERATORS.has(node.operatorToken.kind)) {
    return true
  }
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return true
  if (ts.isCallExpression(node)) {
    const callee = node.expression
    if (ts.isIdentifier(callee) && IGNORED_CALL_NAMES.has(callee.text)) return true
    if (
      ts.isPropertyAccessExpression(callee) &&
      (callee.name.text === 'mutate' || callee.name.text === 'mutateAsync')
    ) {
      return true
    }
  }
  return false
}

function isNonUiPropertyKey(node: ts.Node): boolean {
  return (
    (ts.isPropertyAssignment(node.parent) && node.parent.name === node) ||
    (ts.isElementAccessExpression(node.parent) && node.parent.argumentExpression === node)
  )
}

function collectExpressionTextLiterals(
  expr: ts.Node,
  sourceFile: ts.SourceFile,
  results: Array<{ text: string; line: number }>,
) {
  function visit(node: ts.Node) {
    if (shouldSkipExpressionSubtree(node, expr)) return

    if (isStringTextToken(node)) {
      if (!isNonUiPropertyKey(node) && !isInsideNestedJsx(node, expr)) {
        const text = node.text.trim()
        if (text) {
          results.push({ text, line: getLineNumber(sourceFile, node) })
        }
      }
      return
    }

    ts.forEachChild(node, visit)
  }

  visit(expr)
}

export function scanTsxForCopyViolations(filePath: string, sourceText: string): CopyViolation[] {
  const sourceFile = ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.TSX,
  )
  const segments: Array<{ text: string; line: number }> = []

  function walk(node: ts.Node) {
    if (ts.isJsxText(node)) {
      const text = node.getText(sourceFile).trim()
      if (text) {
        segments.push({ text, line: getLineNumber(sourceFile, node) })
      }
    } else if (ts.isJsxAttribute(node)) {
      const propName = node.name.getText(sourceFile)
      if (USER_FACING_PROPS.has(propName) && node.initializer) {
        if (ts.isStringLiteral(node.initializer)) {
          const text = node.initializer.text.trim()
          if (text) {
            segments.push({ text, line: getLineNumber(sourceFile, node.initializer) })
          }
        } else if (ts.isJsxExpression(node.initializer) && node.initializer.expression) {
          collectExpressionTextLiterals(node.initializer.expression, sourceFile, segments)
        }
      }
    } else if (
      ts.isJsxExpression(node) &&
      node.expression &&
      node.parent &&
      (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))
    ) {
      collectExpressionTextLiterals(node.expression, sourceFile, segments)
    }

    ts.forEachChild(node, walk)
  }

  walk(sourceFile)

  const violations: CopyViolation[] = []
  for (const seg of segments) {
    for (const rule of FORBIDDEN_COPY_RULES) {
      if (rule.pattern.test(seg.text)) {
        violations.push({
          file: filePath,
          line: seg.line,
          ruleId: rule.id,
          snippet: seg.text.slice(0, 120),
          reason: rule.reason,
        })
      }
    }
  }
  return violations
}

describe('UI copy static AST guard', () => {
  it('scans all pages and components under frontend/src/', () => {
    expect(Object.keys(PAGE_FILES).length).toBeGreaterThanOrEqual(9)
    expect(Object.keys(COMPONENT_FILES).length).toBeGreaterThan(0)
  })

  it('rejects leaked REST paths, HTTP headers/codes, query params, and snake_case keys in all pages and components', () => {
    const allFiles: Record<string, string> = {
      ...PAGE_FILES,
      ...COMPONENT_FILES,
    }
    const violations: CopyViolation[] = []

    for (const [filePath, sourceText] of Object.entries(allFiles)) {
      violations.push(...scanTsxForCopyViolations(filePath, sourceText))
    }

    expect(
      violations,
      violations
        .map((v) => `${v.file}:${v.line} [${v.ruleId}] ${v.reason} -> "${v.snippet}"`)
        .join('\n'),
    ).toEqual([])
  })

  it('detects leaked technical copy in a synthetic TSX fixture while ignoring comments and non-UI props', () => {
    const syntheticFixture = `
      // Comment mentioning GET / PUT /api/v1/settings and Idempotency-Key must be ignored
      export function Demo() {
        const key = 'run_minutes'
        return (
          <div className="group_by=day" data-key="TemplateInput">
            <select value="run_minutes">
              <option value="succeeded">已分配</option>
            </select>
            <PanelHeader
              title="配置 (run_minutes)"
              description="对应 GET / PUT /api/v1/settings?group_by=day"
            />
            <p>将调用 POST /api/v1/deployments/{'{id}'}/cancel 并携带 Idempotency-Key</p>
          </div>
        )
      }
    `
    const violations = scanTsxForCopyViolations('synthetic.tsx', syntheticFixture)
    const ruleIds = new Set(violations.map((v) => v.ruleId))

    expect(ruleIds.has('snake-case-setting-keys')).toBe(true)
    expect(ruleIds.has('rest-api-path')).toBe(true)
    expect(ruleIds.has('http-method-template')).toBe(true)
    expect(ruleIds.has('group-by-param')).toBe(true)
    expect(ruleIds.has('idempotency-header')).toBe(true)
    // Non-UI attributes (data-key="TemplateInput") must NOT trigger
    expect(ruleIds.has('internal-type-name')).toBe(false)
  })
})
