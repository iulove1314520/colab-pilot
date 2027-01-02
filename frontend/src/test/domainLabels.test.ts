import { describe, expect, it } from 'vitest'
import contractEnumsRaw from '../../../contracts/enums.json?raw'
import openApiRaw from '../../../contracts/openapi.json?raw'
import {
  ACCOUNT_STATUS_BADGE,
  AUTO_SCHEDULE_OUTCOME_BADGE,
  DEFAULT_ERROR_LABEL,
  DEPLOY_STATUS_BADGE,
  ERROR_CODE_LABELS,
  formatApiError,
  formatErrorCode,
  getHistoryStatusBadge,
  getMetricsSourceBadge,
  getPluginSourceLabel,
  HEALTH_PROVIDER_BADGE,
  HEALTH_STATUS_LABEL,
  HISTORY_FILTER_STATUSES,
  KIND_LABELS,
  METRICS_SOURCE_BADGE,
  PLUGIN_SOURCE_LABEL,
  PREFLIGHT_PROVIDER_LABEL,
  RATE_SOURCE_LABEL,
  SESSION_ACCESS_LABEL,
  SESSION_OWNERSHIP_BADGE,
  SESSION_OWNERSHIP_LABEL,
  SESSION_STATE_BADGE,
  SESSION_WATCHDOG_LABEL,
  STAGE_LABELS,
  STAGE_STATUS_TEXT,
  TASK_STATE_BADGE,
  WS_EVENT_LABELS,
  WS_STATE_BADGE,
} from '@/lib/domainLabels'
import { ApiError } from '@/api/client'
import type { ConnectionState, ErrorCode, EventType } from '@/types/api'

const contractEnums = JSON.parse(contractEnumsRaw) as Record<string, string[]>
const openApi = JSON.parse(openApiRaw) as {
  components: {
    schemas: {
      ErrorCode: { enum: string[] }
      EventType: { enum: string[] }
    }
  }
}

function assertNonEmptyChineseOrDisplayLabel(label: string, context: string) {
  expect(typeof label, `${context} should be a string`).toBe('string')
  expect(label.trim().length, `${context} should be non-empty`).toBeGreaterThan(0)
}

describe('domainLabels completeness against contracts/enums.json', () => {
  const stringMapChecks: Array<{
    contractKey: string
    mapName: string
    map: Record<string, string>
  }> = [
    { contractKey: 'ErrorCode', mapName: 'ERROR_CODE_LABELS', map: ERROR_CODE_LABELS },
    { contractKey: 'EventType', mapName: 'WS_EVENT_LABELS', map: WS_EVENT_LABELS },
    { contractKey: 'Rate.source', mapName: 'RATE_SOURCE_LABEL', map: RATE_SOURCE_LABEL },
    { contractKey: 'Kind', mapName: 'KIND_LABELS', map: KIND_LABELS },
    { contractKey: 'StageName', mapName: 'STAGE_LABELS', map: STAGE_LABELS },
    { contractKey: 'Stage.status', mapName: 'STAGE_STATUS_TEXT', map: STAGE_STATUS_TEXT },
    {
      contractKey: 'Session.ownership',
      mapName: 'SESSION_OWNERSHIP_LABEL',
      map: SESSION_OWNERSHIP_LABEL,
    },
    {
      contractKey: 'Session.watchdog',
      mapName: 'SESSION_WATCHDOG_LABEL',
      map: SESSION_WATCHDOG_LABEL,
    },
    {
      contractKey: 'Session.access',
      mapName: 'SESSION_ACCESS_LABEL',
      map: SESSION_ACCESS_LABEL,
    },
    { contractKey: 'Health.status', mapName: 'HEALTH_STATUS_LABEL', map: HEALTH_STATUS_LABEL },
    {
      contractKey: 'Preflight.provider',
      mapName: 'PREFLIGHT_PROVIDER_LABEL',
      map: PREFLIGHT_PROVIDER_LABEL,
    },
  ]

  for (const { contractKey, mapName, map } of stringMapChecks) {
    it(`covers every contracts/enums.json["${contractKey}"] value in ${mapName}`, () => {
      const expectedKeys = [...contractEnums[contractKey]].sort()
      expect(Object.keys(map).sort()).toEqual(expectedKeys)
      for (const key of expectedKeys) {
        assertNonEmptyChineseOrDisplayLabel(map[key], `${mapName}["${key}"]`)
      }
    })
  }

  const badgeMapChecks: Array<{
    contractKey: string
    mapName: string
    map: Record<string, { label: string; tone: string }>
  }> = [
    { contractKey: 'TaskState', mapName: 'TASK_STATE_BADGE', map: TASK_STATE_BADGE },
    {
      contractKey: 'DeploymentState',
      mapName: 'DEPLOY_STATUS_BADGE',
      map: DEPLOY_STATUS_BADGE,
    },
    { contractKey: 'SessionState', mapName: 'SESSION_STATE_BADGE', map: SESSION_STATE_BADGE },
    {
      contractKey: 'Session.ownership',
      mapName: 'SESSION_OWNERSHIP_BADGE',
      map: SESSION_OWNERSHIP_BADGE,
    },
    { contractKey: 'Account.status', mapName: 'ACCOUNT_STATUS_BADGE', map: ACCOUNT_STATUS_BADGE },
    { contractKey: 'Metrics.source', mapName: 'METRICS_SOURCE_BADGE', map: METRICS_SOURCE_BADGE },
    { contractKey: 'Health.provider', mapName: 'HEALTH_PROVIDER_BADGE', map: HEALTH_PROVIDER_BADGE },
    {
      contractKey: 'AutoScheduleOutcome',
      mapName: 'AUTO_SCHEDULE_OUTCOME_BADGE',
      map: AUTO_SCHEDULE_OUTCOME_BADGE,
    },
  ]

  for (const { contractKey, mapName, map } of badgeMapChecks) {
    it(`covers every contracts/enums.json["${contractKey}"] value in ${mapName}`, () => {
      const expectedKeys = [...contractEnums[contractKey]].sort()
      expect(Object.keys(map).sort()).toEqual(expectedKeys)
      for (const key of expectedKeys) {
        assertNonEmptyChineseOrDisplayLabel(map[key].label, `${mapName}["${key}"].label`)
        expect(map[key].label).not.toBe(key)
      }
    })
  }

  it('provides localized labels for plugin sources, metrics fallback, and history statuses', () => {
    expect(PLUGIN_SOURCE_LABEL.pilot).toBe('官方内置')
    expect(getPluginSourceLabel('pilot')).toBe('官方内置')
    expect(getPluginSourceLabel('community')).toBe('外部插件')

    expect(getMetricsSourceBadge(undefined, 'mock').label).toBe('旧版模拟快照')
    expect(getMetricsSourceBadge(undefined, 'colab').label).toBe('监控来源不可用')

    const taskStates = new Set(contractEnums.TaskState)
    expect(HISTORY_FILTER_STATUSES.length).toBeGreaterThan(0)
    expect(HISTORY_FILTER_STATUSES).not.toContain('released')
    for (const st of HISTORY_FILTER_STATUSES) {
      expect(taskStates.has(st), `HISTORY_FILTER_STATUSES entry "${st}" must be a TaskState`).toBe(
        true,
      )
      const badge = getHistoryStatusBadge(st)
      assertNonEmptyChineseOrDisplayLabel(badge.label, `getHistoryStatusBadge("${st}")`)
      expect(badge.label).not.toBe(st)
    }

    expect(getHistoryStatusBadge('succeeded').tone).toBe('active')
    expect(getHistoryStatusBadge('timed_out').tone).toBe('warn')
    expect(getHistoryStatusBadge('failed').tone).toBe('danger')
    expect(getHistoryStatusBadge('cancelled').tone).toBe('neutral')
    expect(getHistoryStatusBadge('released').tone).toBe('neutral')
    expect(getHistoryStatusBadge('unexpected_status')).toEqual({
      label: 'unexpected_status',
      tone: 'neutral',
    })
  })

  it('maps every ConnectionState in WS_STATE_BADGE with expected tones and localized labels', () => {
    const expectedStates: ConnectionState[] = [
      'auth_failed',
      'connected',
      'disconnected',
      'reconnecting',
    ]
    expect(Object.keys(WS_STATE_BADGE).sort()).toEqual(expectedStates)

    expect(WS_STATE_BADGE.connected).toEqual({
      label: 'WebSocket 已连接',
      headerLabel: '后端已连接',
      compactLabel: '在线',
      tone: 'active',
    })
    expect(WS_STATE_BADGE.reconnecting).toEqual({
      label: '正在重连',
      headerLabel: '重连中',
      compactLabel: '离线',
      tone: 'warn',
    })
    expect(WS_STATE_BADGE.auth_failed).toEqual({
      label: '认证失败',
      headerLabel: '认证失败',
      compactLabel: '离线',
      tone: 'danger',
    })
    expect(WS_STATE_BADGE.disconnected).toEqual({
      label: '已断开',
      headerLabel: '未连接',
      compactLabel: '离线',
      tone: 'danger',
    })
  })

  it('maps expected badge tones in HEALTH_PROVIDER_BADGE and TASK_STATE_BADGE', () => {
    expect(HEALTH_PROVIDER_BADGE.colab.tone).toBe('active')
    expect(HEALTH_PROVIDER_BADGE.mock.tone).toBe('warn')
    expect(HEALTH_PROVIDER_BADGE.disabled.tone).toBe('danger')

    expect(TASK_STATE_BADGE.queued.tone).toBe('active')
    expect(TASK_STATE_BADGE.requesting.tone).toBe('active')
    expect(TASK_STATE_BADGE.waiting.tone).toBe('active')
    expect(TASK_STATE_BADGE.paused.tone).toBe('warn')
    expect(TASK_STATE_BADGE.reconciling.tone).toBe('warn')
    expect(TASK_STATE_BADGE.succeeded.tone).toBe('active')
    expect(TASK_STATE_BADGE.failed.tone).toBe('danger')
    expect(TASK_STATE_BADGE.timed_out.tone).toBe('warn')
    expect(TASK_STATE_BADGE.cancelled.tone).toBe('neutral')
  })

  it('covers every ErrorCode and EventType in contracts/openapi.json with plain Chinese labels', () => {
    const openApiErrorCodes = [...openApi.components.schemas.ErrorCode.enum].sort()
    const openApiEventTypes = [...openApi.components.schemas.EventType.enum].sort()

    expect(Object.keys(ERROR_CODE_LABELS).sort()).toEqual(openApiErrorCodes)
    expect(Object.keys(WS_EVENT_LABELS).sort()).toEqual(openApiEventTypes)

    for (const code of openApiErrorCodes) {
      const label = formatErrorCode(code)
      expect(label, `ERROR_CODE_LABELS["${code}"] should contain Chinese text`).toMatch(/[\u4e00-\u9fff]/)
      expect(label).not.toBe(code)
      expect(label).not.toMatch(/[a-z]+_[a-z]+/)
    }

    for (const eventType of openApiEventTypes) {
      const label = WS_EVENT_LABELS[eventType as EventType]
      expect(label, `WS_EVENT_LABELS["${eventType}"] should contain Chinese text`).toMatch(/[\u4e00-\u9fff]/)
      expect(label).not.toBe(eventType)
      expect(label).not.toMatch(/[a-z]+\.[a-z]+/)
      expect(label).not.toMatch(/[a-z]+_[a-z]+/)
    }

    expect(formatErrorCode('rate_limited', { retryAfterSeconds: 45 })).toContain('45 秒')
    expect(formatErrorCode('future_unmapped_error_code')).toBe(DEFAULT_ERROR_LABEL)
    expect(formatErrorCode('future_unmapped_error_code')).not.toContain('future_unmapped_error_code')
  })

  it('formats ApiError codes into localized Simplified Chinese messages', () => {
    const requiredCodes: ErrorCode[] = [
      'conflict',
      'ownership_unknown',
      'unsupported',
      'not_found',
      'invalid_request',
      'low_balance',
      'auth_expired',
      'rate_limited',
      'idempotency_conflict',
      'plugin_untrusted',
    ]
    for (const code of requiredCodes) {
      expect(ERROR_CODE_LABELS[code]).toBeTruthy()
      const formatted = formatApiError(new ApiError(code, 409, code), '操作失败')
      expect(formatted).toBe(ERROR_CODE_LABELS[code])
      expect(formatted).not.toBe(code)
    }

    expect(
      formatApiError(new ApiError('rate_limited', 429, 'rate_limited', 'req_1', 30), '操作失败'),
    ).toContain('30 秒')

    expect(
      formatApiError(new ApiError('conflict', 409, 'conflict'), '接管失败', {
        conflict: '实例接管窗口已过期，请重新申请实例',
      }),
    ).toBe('实例接管窗口已过期，请重新申请实例')

    expect(formatApiError(new Error('请先修正表单参数校验错误'), '发起部署失败')).toBe(
      '请先修正表单参数校验错误',
    )
    expect(formatApiError(new Error('low_balance'), '发起部署失败')).toBe(
      ERROR_CODE_LABELS.low_balance,
    )
    expect(formatApiError('unexpected', '发起部署失败')).toBe('发起部署失败')
  })
})
