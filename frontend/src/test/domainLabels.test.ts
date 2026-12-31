import { describe, expect, it } from 'vitest'
import contractEnumsRaw from '../../../contracts/enums.json?raw'
import {
  ACCOUNT_STATUS_BADGE,
  AUTO_SCHEDULE_OUTCOME_BADGE,
  DEPLOY_STATUS_BADGE,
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
} from '@/lib/domainLabels'

const contractEnums = JSON.parse(contractEnumsRaw) as Record<string, string[]>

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

    for (const st of HISTORY_FILTER_STATUSES) {
      const badge = getHistoryStatusBadge(st)
      assertNonEmptyChineseOrDisplayLabel(badge.label, `getHistoryStatusBadge("${st}")`)
      expect(badge.label).not.toBe(st)
    }
  })
})
