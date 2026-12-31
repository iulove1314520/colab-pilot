import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { queryKeys } from '@/api/endpoints'
import {
  analyticsQueryOptions,
  dashboardQueryOptions,
  deploymentsQueryOptions,
  healthQueryOptions,
  invalidateAccountState,
  invalidateAutoScheduleState,
  invalidateDeploymentState,
  invalidatePasskeys,
  invalidateSessionState,
  invalidateSettingsState,
  invalidateTaskState,
  invalidateTemplateState,
  lastDeploymentQueryOptions,
  sessionsQueryOptions,
  tasksQueryOptions,
} from '@/hooks'

function createPopulatedQueryClient() {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { staleTime: Infinity },
    },
  })

  const seed = (queryKey: readonly unknown[], value: unknown = { ok: true }) => {
    qc.setQueryData(queryKey, value)
  }

  seed(queryKeys.tasks)
  seed(queryKeys.taskAttempts('task_1', 10, 0))
  seed(queryKeys.taskAttempts('task_1', 10, 10))
  seed(queryKeys.autoSchedule)
  seed(queryKeys.dashboard)
  seed(queryKeys.sessions)
  seed(queryKeys.history({ limit: 6, offset: 0 }))
  seed(queryKeys.history({ limit: 10, offset: 10, gpu: 'A100' }))
  seed(queryKeys.deployments)
  seed(queryKeys.lastDeployment)
  seed(queryKeys.accounts)
  seed(queryKeys.templates)
  seed(queryKeys.settings)
  seed(queryKeys.passkeys)

  return qc
}

function isInvalidated(qc: QueryClient, queryKey: readonly unknown[]): boolean {
  return qc.getQueryState(queryKey)?.isInvalidated === true
}

describe('queryKeys and domain queryOptions', () => {
  it('generates distinct analytics keys for DashboardPage (14d) vs AnalyticsPage (30d)', () => {
    const dashboardKey = queryKeys.analytics('day', undefined, undefined, { limit: 14 })
    const analyticsKey = queryKeys.analytics('day', undefined, undefined, { limit: 30 })
    const offsetKey = queryKeys.analytics('day', undefined, undefined, {
      limit: 30,
      offset: 30,
    })

    expect(dashboardKey).not.toEqual(analyticsKey)
    expect(analyticsKey).not.toEqual(offsetKey)
    expect(dashboardKey).toContain(14)
    expect(analyticsKey).toContain(30)
    expect(offsetKey).toContain(30)

    const qc = new QueryClient()
    const dashOpts = analyticsQueryOptions({ group_by: 'day', limit: 14 })
    const fullOpts = analyticsQueryOptions({ group_by: 'day', limit: 30 })

    expect(dashOpts.queryKey).not.toEqual(fullOpts.queryKey)

    const dashBucket = {
      key: '2026-01-14',
      requests: 1,
      successes: 1,
      success_ratio: 1,
      average_wait_seconds: 10,
      runtime_seconds: 3600,
      estimated_cu: 1.5,
      measured_cu: 1.5,
    }
    const fullBucket = {
      ...dashBucket,
      key: '2026-01-30',
      measured_cu: 3.2,
    }

    qc.setQueryData(dashOpts.queryKey, { items: [dashBucket], total: 14 })
    qc.setQueryData(fullOpts.queryKey, { items: [fullBucket], total: 30 })

    expect(qc.getQueryData(dashOpts.queryKey)).toEqual({ items: [dashBucket], total: 14 })
    expect(qc.getQueryData(fullOpts.queryKey)).toEqual({ items: [fullBucket], total: 30 })
  })

  it('distinguishes analytics keys across metric, timezone, gpu, and date bounds', () => {
    const base = analyticsQueryOptions({
      group_by: 'weekday_hour',
      limit: 168,
      metric: 'attempts',
      timezone: 'Asia/Taipei',
    }).queryKey
    const withGpu = analyticsQueryOptions({
      group_by: 'weekday_hour',
      limit: 168,
      metric: 'attempts',
      timezone: 'Asia/Taipei',
      gpu: 'A100',
    }).queryKey
    const withTz = analyticsQueryOptions({
      group_by: 'weekday_hour',
      limit: 168,
      metric: 'attempts',
      timezone: 'UTC',
    }).queryKey

    expect(base).not.toEqual(withGpu)
    expect(base).not.toEqual(withTz)
  })

  it('matches taskAttempts and history prefix keys cleanly', async () => {
    const qc = createPopulatedQueryClient()

    await qc.invalidateQueries({ queryKey: queryKeys.taskAttemptsAll })
    expect(isInvalidated(qc, queryKeys.taskAttempts('task_1', 10, 0))).toBe(true)
    expect(isInvalidated(qc, queryKeys.taskAttempts('task_1', 10, 10))).toBe(true)
    expect(isInvalidated(qc, queryKeys.tasks)).toBe(false)
    expect(isInvalidated(qc, queryKeys.history({ limit: 6, offset: 0 }))).toBe(false)

    await qc.invalidateQueries({ queryKey: queryKeys.historyAll })
    expect(isInvalidated(qc, queryKeys.history({ limit: 6, offset: 0 }))).toBe(true)
    expect(isInvalidated(qc, queryKeys.history({ limit: 10, offset: 10, gpu: 'A100' }))).toBe(true)
    expect(isInvalidated(qc, queryKeys.sessions)).toBe(false)
  })

  it('exposes standardized default refetchInterval rules in shared queryOptions factories', () => {
    expect(healthQueryOptions().refetchInterval).toBe(30_000)
    expect(dashboardQueryOptions().refetchInterval).toBe(15_000)
    expect(sessionsQueryOptions().refetchInterval).toBe(15_000)
    expect(tasksQueryOptions().refetchInterval).toBe(4_000)
    expect(deploymentsQueryOptions().refetchInterval).toBe(4_000)
    expect(lastDeploymentQueryOptions().refetchInterval).toBe(4_000)
  })
})

describe('shared invalidation helpers', () => {
  it('invalidateTaskState invalidates tasks, taskAttempts prefix, and dashboard', async () => {
    const qc = createPopulatedQueryClient()
    await invalidateTaskState(qc)

    expect(isInvalidated(qc, queryKeys.tasks)).toBe(true)
    expect(isInvalidated(qc, queryKeys.taskAttempts('task_1', 10, 0))).toBe(true)
    expect(isInvalidated(qc, queryKeys.taskAttempts('task_1', 10, 10))).toBe(true)
    expect(isInvalidated(qc, queryKeys.dashboard)).toBe(true)
    expect(isInvalidated(qc, queryKeys.sessions)).toBe(false)
    expect(isInvalidated(qc, queryKeys.templates)).toBe(false)
  })

  it('invalidateAutoScheduleState invalidates autoSchedule, tasks, and dashboard', async () => {
    const qc = createPopulatedQueryClient()
    await invalidateAutoScheduleState(qc)

    expect(isInvalidated(qc, queryKeys.autoSchedule)).toBe(true)
    expect(isInvalidated(qc, queryKeys.tasks)).toBe(true)
    expect(isInvalidated(qc, queryKeys.dashboard)).toBe(true)
    expect(isInvalidated(qc, queryKeys.sessions)).toBe(false)
  })

  it('invalidateSessionState invalidates sessions, dashboard, history, and optionally deployments', async () => {
    const qc1 = createPopulatedQueryClient()
    await invalidateSessionState(qc1)

    expect(isInvalidated(qc1, queryKeys.sessions)).toBe(true)
    expect(isInvalidated(qc1, queryKeys.dashboard)).toBe(true)
    expect(isInvalidated(qc1, queryKeys.history({ limit: 6, offset: 0 }))).toBe(true)
    expect(isInvalidated(qc1, queryKeys.deployments)).toBe(false)
    expect(isInvalidated(qc1, queryKeys.lastDeployment)).toBe(false)

    const qc2 = createPopulatedQueryClient()
    await invalidateSessionState(qc2, { includeDeployments: true })

    expect(isInvalidated(qc2, queryKeys.deployments)).toBe(true)
    expect(isInvalidated(qc2, queryKeys.lastDeployment)).toBe(true)
  })

  it('invalidateDeploymentState invalidates deployments, lastDeployment, dashboard, and optionally sessions', async () => {
    const qc1 = createPopulatedQueryClient()
    await invalidateDeploymentState(qc1)

    expect(isInvalidated(qc1, queryKeys.deployments)).toBe(true)
    expect(isInvalidated(qc1, queryKeys.lastDeployment)).toBe(true)
    expect(isInvalidated(qc1, queryKeys.dashboard)).toBe(true)
    expect(isInvalidated(qc1, queryKeys.sessions)).toBe(false)

    const qc2 = createPopulatedQueryClient()
    await invalidateDeploymentState(qc2, { includeSessions: true })

    expect(isInvalidated(qc2, queryKeys.sessions)).toBe(true)
  })

  it('invalidateAccountState, invalidateTemplateState, invalidateSettingsState, and invalidatePasskeys target their domains', async () => {
    const qc = createPopulatedQueryClient()

    await invalidateAccountState(qc)
    expect(isInvalidated(qc, queryKeys.accounts)).toBe(true)
    expect(isInvalidated(qc, queryKeys.dashboard)).toBe(true)
    expect(isInvalidated(qc, queryKeys.templates)).toBe(false)

    await invalidateTemplateState(qc)
    expect(isInvalidated(qc, queryKeys.templates)).toBe(true)
    expect(isInvalidated(qc, queryKeys.settings)).toBe(false)

    await invalidateSettingsState(qc)
    expect(isInvalidated(qc, queryKeys.settings)).toBe(true)
    expect(isInvalidated(qc, queryKeys.passkeys)).toBe(false)

    await invalidatePasskeys(qc)
    expect(isInvalidated(qc, queryKeys.passkeys)).toBe(true)
  })
})
