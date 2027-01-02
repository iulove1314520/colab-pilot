import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import contractEnumsRaw from '../../../contracts/enums.json?raw'
import openApiRaw from '../../../contracts/openapi.json?raw'
import wsContractRaw from '../../../contracts/websocket.json?raw'
import {
  WS_CLOSE_CODES,
  WS_HEARTBEAT_TIMEOUT_MS,
  WS_RECONNECT_MAX_MS,
  WS_RECONNECT_MIN_MS,
} from '../api/wsClient'
import apiTypesRaw from '../types/api.ts?raw'
import generatedTypesRaw from '../types/openapi.generated.ts?raw'

const API_PRODUCTION_MODULES = import.meta.glob('/src/api/*.ts', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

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

const VIRTUAL_LIB = `
type NonNullable<T> = T & {}
type Exclude<T, U> = T extends U ? never : T
type Pick<T, K extends keyof T> = { [P in K]: T[P] }
type Omit<T, K extends keyof unknown> = Pick<T, Exclude<keyof T, K>>
type Record<K extends keyof unknown, T> = { [P in K]: T }
`

const VIRTUAL_FILES: Record<string, string> = {
  '/virtual/lib.d.ts': VIRTUAL_LIB,
  '/virtual/api.ts': apiTypesRaw,
  '/virtual/openapi.generated.ts': generatedTypesRaw,
}

function createTypesProgram() {
  const options: ts.CompilerOptions = {
    strict: true,
    noEmit: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    skipLibCheck: true,
  }
  const host: ts.CompilerHost = {
    getSourceFile(fileName, languageVersion) {
      const text = VIRTUAL_FILES[fileName]
      if (text === undefined) return undefined
      return ts.createSourceFile(fileName, text, languageVersion, true)
    },
    writeFile: () => {},
    getDefaultLibFileName: () => '/virtual/lib.d.ts',
    useCaseSensitiveFileNames: () => true,
    getCanonicalFileName: (f) => f,
    getCurrentDirectory: () => '/virtual',
    getNewLine: () => '\n',
    fileExists: (fileName) => fileName in VIRTUAL_FILES,
    readFile: (fileName) => VIRTUAL_FILES[fileName],
  }
  const program = ts.createProgram(Object.keys(VIRTUAL_FILES), options, host)
  const checker = program.getTypeChecker()
  const apiSource = program.getSourceFile('/virtual/api.ts')
  const generatedSource = program.getSourceFile('/virtual/openapi.generated.ts')
  if (!apiSource || !generatedSource) {
    throw new Error('Failed to load api.ts or openapi.generated.ts in TypeScript program')
  }
  return { checker, apiSource, generatedSource }
}

function getExportedType(
  checker: ts.TypeChecker,
  sourceFile: ts.SourceFile,
  name: string,
): ts.Type | null {
  const moduleSymbol = checker.getSymbolAtLocation(sourceFile)
  if (!moduleSymbol) return null
  const exported = checker.getExportsOfModule(moduleSymbol).find((s) => s.name === name)
  if (!exported) return null
  const symbol =
    exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported
  return checker.getDeclaredTypeOfSymbol(symbol)
}

function extractStringLiteralUnion(type: ts.Type): string[] | null {
  if (type.isStringLiteral()) return [type.value]
  if (type.isUnion()) {
    const values: string[] = []
    for (const member of type.types) {
      if (!member.isStringLiteral()) return null
      values.push(member.value)
    }
    return values
  }
  return null
}

function getPropertyType(checker: ts.TypeChecker, parent: ts.Type, propName: string): ts.Type {
  const prop = parent.getProperty(propName)
  if (!prop) {
    throw new Error(`Missing property "${propName}" on type "${checker.typeToString(parent)}"`)
  }
  return checker.getTypeOfSymbolAtLocation(prop, prop.valueDeclaration ?? prop.declarations![0])
}

describe('Frontend contract enum & OpenAPI schema sync', () => {
  const contractEnums = JSON.parse(contractEnumsRaw) as Record<string, string[]>
  const openApi = JSON.parse(openApiRaw) as {
    components: { schemas: Record<string, unknown> }
    paths: Record<string, Record<string, unknown>>
  }
  const { checker, apiSource, generatedSource } = createTypesProgram()

  it('maps every enum group in contracts/enums.json to a frontend union type', () => {
    const contractKeys = Object.keys(contractEnums).sort()
    const mappedKeys = Object.keys(CONTRACT_TO_FRONTEND_TYPE).sort()
    expect(mappedKeys).toEqual(contractKeys)
  })

  for (const [contractKey, frontendTypeName] of Object.entries(CONTRACT_TO_FRONTEND_TYPE)) {
    it(`keeps ${frontendTypeName} in sync with contracts/enums.json["${contractKey}"]`, () => {
      const expectedValues = [...contractEnums[contractKey]].sort()
      expect(expectedValues, `Missing contract enum "${contractKey}"`).toBeDefined()

      const resolved = getExportedType(checker, apiSource, frontendTypeName)
      expect(
        resolved,
        `Missing exported type "${frontendTypeName}" in frontend/src/types/api.ts`,
      ).not.toBeNull()

      const actualValues = resolved ? extractStringLiteralUnion(resolved) : null
      expect(
        actualValues,
        `Expected "${frontendTypeName}" to resolve to a string-literal union`,
      ).not.toBeNull()
      expect([...(actualValues ?? [])].sort()).toEqual(expectedValues)
    })
  }

  it('generates every OpenAPI component schema in src/types/openapi.generated.ts', () => {
    const componentsType = getExportedType(checker, generatedSource, 'components')
    expect(componentsType).not.toBeNull()

    const schemasType = getPropertyType(checker, componentsType!, 'schemas')
    const generatedSchemaNames = schemasType
      .getProperties()
      .map((p) => p.name)
      .sort()
    const openApiSchemaNames = Object.keys(openApi.components.schemas).sort()

    expect(generatedSchemaNames).toEqual(openApiSchemaNames)
  })

  it('generates every OpenAPI path in src/types/openapi.generated.ts', () => {
    const pathsType = getExportedType(checker, generatedSource, 'paths')
    expect(pathsType).not.toBeNull()

    const generatedPaths = pathsType!
      .getProperties()
      .map((p) => p.name)
      .sort()
    const openApiPaths = Object.keys(openApi.paths).sort()

    expect(generatedPaths).toEqual(openApiPaths)
  })

  it('enforces exact OpenAPI types for Task, Deployment, HistoryItem, and AutoSchedule', () => {
    const taskType = getExportedType(checker, apiSource, 'Task')!
    const taskErrorType = getPropertyType(checker, taskType, 'error')
    expect(taskErrorType.isUnion()).toBe(true)
    const taskErrorNonNull = checker.getNonNullableType(taskErrorType)
    expect(extractStringLiteralUnion(taskErrorNonNull)?.sort()).toEqual(
      [...contractEnums.ErrorCode].sort(),
    )

    const deploymentType = getExportedType(checker, apiSource, 'Deployment')!
    const deploymentErrorType = getPropertyType(checker, deploymentType, 'error')
    const deploymentErrorNonNull = checker.getNonNullableType(deploymentErrorType)
    expect(extractStringLiteralUnion(deploymentErrorNonNull)?.sort()).toEqual(
      [...contractEnums.ErrorCode].sort(),
    )
    const deploymentTemplateIdType = getPropertyType(checker, deploymentType, 'template_id')
    expect(deploymentTemplateIdType.flags & ts.TypeFlags.String).not.toBe(0)
    expect(deploymentTemplateIdType.isUnion()).toBe(false)

    const historyItemType = getExportedType(checker, apiSource, 'HistoryItem')!
    const historyTaskType = getPropertyType(checker, historyItemType, 'task')
    expect(historyTaskType.isUnion()).toBe(false)
    expect(historyTaskType.getProperty('id')).toBeDefined()
    const historyWaitSecondsType = getPropertyType(checker, historyItemType, 'wait_seconds')
    expect(historyWaitSecondsType.flags & ts.TypeFlags.Number).not.toBe(0)
    expect(historyWaitSecondsType.isUnion()).toBe(false)

    const autoScheduleType = getExportedType(checker, apiSource, 'AutoSchedule')
    const autoScheduleInputType = getExportedType(checker, apiSource, 'AutoScheduleInput')
    expect(autoScheduleType).not.toBeNull()
    expect(autoScheduleInputType).not.toBeNull()
    expect(autoScheduleType!.getProperty('active_now')).toBeDefined()
    expect(autoScheduleInputType!.getProperty('weekdays')).toBeDefined()
  })

  it('keeps frontend WebSocket constants, close codes, timing invariants, and frame types in sync with contracts/websocket.json', () => {
    const wsContract = JSON.parse(wsContractRaw) as {
      timing: {
        heartbeat_interval_seconds: number
        heartbeat_timeout_ms: number
        reconnect_min_ms: number
        reconnect_max_ms: number
      }
      close_codes: {
        malformed_input: { code: number }
        authentication_failed: { code: number; close_reason: string }
        origin_denied: { code: number; close_reason: string }
      }
      frames: {
        client: {
          authenticate: {
            oneOf: Array<{ properties: Record<string, { const?: unknown }> }>
          }
        }
        server: {
          ready: { properties: Record<string, { const?: unknown }> }
          heartbeat: { properties: Record<string, { const?: unknown }> }
        }
      }
    }

    expect(WS_HEARTBEAT_TIMEOUT_MS).toBe(wsContract.timing.heartbeat_timeout_ms)
    expect(WS_HEARTBEAT_TIMEOUT_MS).toBeGreaterThan(
      wsContract.timing.heartbeat_interval_seconds * 1000,
    )
    expect(WS_RECONNECT_MIN_MS).toBe(wsContract.timing.reconnect_min_ms)
    expect(WS_RECONNECT_MAX_MS).toBe(wsContract.timing.reconnect_max_ms)

    expect(WS_CLOSE_CODES.malformed_input).toBe(wsContract.close_codes.malformed_input.code)
    expect(WS_CLOSE_CODES.authentication_failed).toBe(
      wsContract.close_codes.authentication_failed.code,
    )
    expect(WS_CLOSE_CODES.origin_denied).toBe(wsContract.close_codes.origin_denied.code)

    const wsCloseReasonType = getExportedType(checker, apiSource, 'WsCloseReason')!
    const closeReasonValues = extractStringLiteralUnion(wsCloseReasonType) ?? []
    expect(closeReasonValues).toContain(wsContract.close_codes.authentication_failed.close_reason)
    expect(closeReasonValues).toContain(wsContract.close_codes.origin_denied.close_reason)

    const [tokenSchema, cookieSchema] = wsContract.frames.client.authenticate.oneOf
    const frameChecks: Array<[string, Record<string, { const?: unknown }>]> = [
      ['WsAuthenticateTokenFrame', tokenSchema.properties],
      ['WsAuthenticateCookieFrame', cookieSchema.properties],
      ['WsReadyFrame', wsContract.frames.server.ready.properties],
      ['WsHeartbeatFrame', wsContract.frames.server.heartbeat.properties],
    ]
    for (const [typeName, schemaProps] of frameChecks) {
      const tsType = getExportedType(checker, apiSource, typeName)
      expect(tsType, `Missing exported WebSocket type ${typeName} in src/types/api.ts`).not.toBeNull()
      const tsPropNames = tsType!
        .getProperties()
        .map((p) => p.name)
        .sort()
      expect(tsPropNames).toEqual(Object.keys(schemaProps).sort())
      const expectedTypeLiteral = schemaProps.type?.const
      if (typeof expectedTypeLiteral === 'string') {
        const typeProp = getPropertyType(checker, tsType!, 'type')
        expect(extractStringLiteralUnion(typeProp)).toEqual([expectedTypeLiteral])
      }
    }
  })

  it('routes all frontend API endpoint calls through typed openapiRequest without raw apiRequest bypasses', () => {
    const violations: string[] = []
    let openapiCallCount = 0

    for (const [modulePath, source] of Object.entries(API_PRODUCTION_MODULES)) {
      if (modulePath.endsWith('/client.ts')) continue
      if (/\bapiRequest\b/.test(source)) {
        violations.push(`${modulePath} calls apiRequest directly instead of openapiRequest`)
      }
      const matches = source.match(/\bopenapiRequest\(/g)
      if (matches) {
        openapiCallCount += matches.length
      }
    }

    expect(violations).toEqual([])
    expect(openapiCallCount).toBeGreaterThanOrEqual(56)

    const historyParamsType = getExportedType(checker, apiSource, 'HistoryQueryParams')!
    const historyStatusType = checker.getNonNullableType(
      getPropertyType(checker, historyParamsType, 'status'),
    )
    expect(extractStringLiteralUnion(historyStatusType)?.sort()).toEqual(
      [...contractEnums.TaskState].sort(),
    )
  })
})
