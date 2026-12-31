import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import contractEnumsRaw from '../../../contracts/enums.json?raw'
import apiTypesRaw from '../types/api.ts?raw'

const CONTRACT_TO_FRONTEND_TYPE: Record<string, string> = {
  ErrorCode: 'ErrorCode',
  EventType: 'EventType',
  Gpu: 'Gpu',
  DeploymentState: 'DeploymentState',
  Kind: 'Kind',
  SessionState: 'SessionState',
  StageName: 'StageName',
  TaskState: 'TaskState',
  Notification: 'NotificationEvent',
  AutoScheduleOutcome: 'AutoScheduleOutcome',
  'Log.level': 'LogLevel',
  'Health.status': 'HealthStatus',
  'Health.provider': 'HealthProvider',
  'Account.status': 'AccountStatus',
  'Metrics.source': 'MetricsSource',
  'Rate.source': 'RateSource',
  'Session.ownership': 'SessionOwnership',
  'Session.watchdog': 'SessionWatchdog',
  'Session.access': 'SessionAccess',
  'Stage.status': 'StageStatus',
  'Preflight.provider': 'PreflightProvider',
  'AuthSessionStatus.method': 'AuthMethod',
  'analytics.group_by': 'AnalyticsGroupBy',
  'analytics.metric': 'AnalyticsMetric',
}

function extractExportedStringUnions(sourceText: string): Map<string, string[]> {
  const sourceFile = ts.createSourceFile('api.ts', sourceText, ts.ScriptTarget.Latest, true)
  const unions = new Map<string, string[]>()

  const collectLiterals = (node: ts.TypeNode, acc: string[]) => {
    if (ts.isUnionTypeNode(node)) {
      for (const member of node.types) {
        collectLiterals(member, acc)
      }
      return
    }
    if (ts.isLiteralTypeNode(node) && ts.isStringLiteral(node.literal)) {
      acc.push(node.literal.text)
    }
  }

  for (const stmt of sourceFile.statements) {
    if (!ts.isTypeAliasDeclaration(stmt)) continue
    const isExported = stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    if (!isExported) continue

    const literals: string[] = []
    collectLiterals(stmt.type, literals)
    if (literals.length > 0) {
      unions.set(stmt.name.text, literals)
    }
  }

  return unions
}

describe('Frontend contract enum sync (contracts/enums.json vs src/types/api.ts)', () => {
  const contractEnums = JSON.parse(contractEnumsRaw) as Record<string, string[]>
  const frontendUnions = extractExportedStringUnions(apiTypesRaw)

  it('maps every enum group in contracts/enums.json to a frontend union type', () => {
    const contractKeys = Object.keys(contractEnums).sort()
    const mappedKeys = Object.keys(CONTRACT_TO_FRONTEND_TYPE).sort()
    expect(mappedKeys).toEqual(contractKeys)
  })

  for (const [contractKey, frontendTypeName] of Object.entries(CONTRACT_TO_FRONTEND_TYPE)) {
    it(`keeps ${frontendTypeName} in sync with contracts/enums.json["${contractKey}"]`, () => {
      const expectedValues = contractEnums[contractKey]
      expect(expectedValues, `Missing contract enum "${contractKey}"`).toBeDefined()

      const actualValues = frontendUnions.get(frontendTypeName)
      expect(
        actualValues,
        `Missing exported string-literal union "${frontendTypeName}" in frontend/src/types/api.ts`,
      ).toBeDefined()

      expect(actualValues).toEqual(expectedValues)
    })
  }
})
