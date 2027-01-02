import * as React from 'react'
import {
  keepPreviousData,
  QueryClient,
  QueryClientProvider,
  queryOptions,
} from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, queryKeys } from '@/api/endpoints'
import * as hooksBarrel from '@/hooks'
import {
  analyticsQueryOptions,
  DASHBOARD_POLL_INTERVAL_MS,
  dashboardQueryOptions,
  DEPLOYMENT_POLL_INTERVAL_MS,
  deploymentsQueryOptions,
  HEALTH_POLL_INTERVAL_MS,
  healthQueryOptions,
  historyQueryOptions,
  invalidateAccountState,
  invalidateAutoScheduleState,
  invalidateDeploymentState,
  invalidatePasskeys,
  invalidateSessionState,
  invalidateSettingsState,
  invalidateTaskState,
  invalidateTemplateState,
  lastDeploymentQueryOptions,
  resolveWsAwareRefetchInterval,
  SCHEDULER_POLL_INTERVAL_MS,
  SESSION_LOGS_POLL_INTERVAL_MS,
  SESSIONS_POLL_INTERVAL_MS,
  sessionsQueryOptions,
  tasksQueryOptions,
  useDashboard,
  useDeploymentLogs,
  useDeployments,
  useHealth,
  useLastDeployment,
  useSessionLogs,
  useSessionMetrics,
  useSessions,
  useTaskAttempts,
  useTaskLogs,
  useTasks,
  useUpdateSettings,
} from '@/hooks'
import { useInvalidatingMutation } from '@/hooks/useInvalidatingMutation'
import { handleRealtimeEvent } from '@/hooks/useRealtimeConnection'
import { useWsAwareQuery } from '@/hooks/useWsAwareQuery'
import { useUiStore } from '@/stores/uiStore'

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

  it('configures placeholderData: keepPreviousData in analyticsQueryOptions and historyQueryOptions', () => {
    expect(analyticsQueryOptions({ group_by: 'day', limit: 30 }).placeholderData).toBe(
      keepPreviousData,
    )
    expect(
      analyticsQueryOptions({ group_by: 'weekday_hour', limit: 168, gpu: 'A100' }).placeholderData,
    ).toBe(keepPreviousData)
    expect(historyQueryOptions({ limit: 10, offset: 0 }).placeholderData).toBe(keepPreviousData)
    expect(historyQueryOptions({ limit: 10, offset: 10, gpu: 'L4' }).placeholderData).toBe(
      keepPreviousData,
    )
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

  it('invalidateDeploymentState invalidates deployments, lastDeployment, dashboard, and supports includeList and includeSessions', async () => {
    const qc1 = createPopulatedQueryClient()
    await invalidateDeploymentState(qc1)

    expect(isInvalidated(qc1, queryKeys.deployments)).toBe(true)
    expect(isInvalidated(qc1, queryKeys.lastDeployment)).toBe(true)
    expect(isInvalidated(qc1, queryKeys.dashboard)).toBe(true)
    expect(isInvalidated(qc1, queryKeys.sessions)).toBe(false)

    const qc2 = createPopulatedQueryClient()
    await invalidateDeploymentState(qc2, { includeSessions: true })

    expect(isInvalidated(qc2, queryKeys.deployments)).toBe(true)
    expect(isInvalidated(qc2, queryKeys.sessions)).toBe(true)

    const qc3 = createPopulatedQueryClient()
    await invalidateDeploymentState(qc3, { includeList: false })

    expect(isInvalidated(qc3, queryKeys.deployments)).toBe(false)
    expect(isInvalidated(qc3, queryKeys.lastDeployment)).toBe(true)
    expect(isInvalidated(qc3, queryKeys.dashboard)).toBe(true)
    expect(isInvalidated(qc3, queryKeys.sessions)).toBe(false)
  })

  it('handleRealtimeEvent skips deployments list invalidation on deployment.updated while keeping lastDeployment and dashboard active', async () => {
    const qcUpdated = createPopulatedQueryClient()
    handleRealtimeEvent(qcUpdated, {
      sequence: 1,
      type: 'deployment.updated',
      at: '2026-01-01T00:00:00Z',
      resource_id: 'dep_01',
      request_id: null,
      log: null,
    })
    await Promise.resolve()

    expect(isInvalidated(qcUpdated, queryKeys.deployments)).toBe(false)
    expect(isInvalidated(qcUpdated, queryKeys.lastDeployment)).toBe(true)
    expect(isInvalidated(qcUpdated, queryKeys.dashboard)).toBe(true)
    expect(isInvalidated(qcUpdated, queryKeys.sessions)).toBe(false)

    const qcSucceeded = createPopulatedQueryClient()
    handleRealtimeEvent(qcSucceeded, {
      sequence: 2,
      type: 'deployment.succeeded',
      at: '2026-01-01T00:01:00Z',
      resource_id: 'dep_01',
      request_id: null,
      log: null,
    })
    await Promise.resolve()

    expect(isInvalidated(qcSucceeded, queryKeys.deployments)).toBe(true)
    expect(isInvalidated(qcSucceeded, queryKeys.lastDeployment)).toBe(true)
    expect(isInvalidated(qcSucceeded, queryKeys.dashboard)).toBe(true)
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

describe('WebSocket-aware query hook polling', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    useUiStore.setState({ wsState: 'disconnected' })
  })

  function createHookWrapper() {
    const qc = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    })
    return function Wrapper({ children }: { children: React.ReactNode }) {
      return React.createElement(QueryClientProvider, { client: qc }, children)
    }
  }

  it('resolveWsAwareRefetchInterval pauses when connected, falls back otherwise, and honors explicit overrides', () => {
    expect(resolveWsAwareRefetchInterval('connected', 4_000)).toBe(false)
    expect(resolveWsAwareRefetchInterval('reconnecting', 4_000)).toBe(4_000)
    expect(resolveWsAwareRefetchInterval('disconnected', 4_000)).toBe(4_000)
    expect(resolveWsAwareRefetchInterval('auth_failed', 4_000)).toBe(4_000)

    // Explicit caller overrides always win
    expect(resolveWsAwareRefetchInterval('connected', 4_000, 2_500)).toBe(2_500)
    expect(resolveWsAwareRefetchInterval('reconnecting', 4_000, false)).toBe(false)
  })

  it('suppresses polling on all WS-covered hooks while connected and resumes immediately on reconnecting', async () => {
    vi.useFakeTimers()
    useUiStore.setState({ wsState: 'connected' })

    const deploymentsSpy = vi.spyOn(api, 'getDeployments').mockResolvedValue({ items: [], total: 0 })
    const lastDepSpy = vi.spyOn(api, 'getLastDeployment').mockResolvedValue(null)
    const depLogsSpy = vi.spyOn(api, 'getDeploymentLogs').mockResolvedValue({ items: [], total: 0 })
    const tasksSpy = vi.spyOn(api, 'getTasks').mockResolvedValue({ items: [], total: 0 })
    const taskLogsSpy = vi.spyOn(api, 'getTaskLogs').mockResolvedValue({ items: [], total: 0 })
    const taskAttemptsSpy = vi
      .spyOn(api, 'getTaskAttempts')
      .mockResolvedValue({ items: [], total: 0 })
    const sessionsSpy = vi.spyOn(api, 'getSessions').mockResolvedValue({ items: [], total: 0 })
    const sessionLogsSpy = vi
      .spyOn(api, 'getSessionLogs')
      .mockResolvedValue({ items: [], total: 0 })
    const dashboardSpy = vi.spyOn(api, 'getDashboard').mockResolvedValue({
      health: { status: 'ok', version: '0.9.0', provider: 'mock', colab_allow_allocate: false },
      account: null,
      task: null,
      session: null,
      last_deployment: null,
    })

    const wrapper = createHookWrapper()
    renderHook(
      () => {
        useDeployments()
        useLastDeployment()
        useDeploymentLogs('dep_1')
        useTasks()
        useTaskLogs('task_1')
        useTaskAttempts('task_1')
        useSessions()
        useSessionLogs('sess_1')
        useDashboard()
      },
      { wrapper },
    )

    // Let initial fetches settle
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50)
    })

    const allSpies = [
      deploymentsSpy,
      lastDepSpy,
      depLogsSpy,
      tasksSpy,
      taskLogsSpy,
      taskAttemptsSpy,
      sessionsSpy,
      sessionLogsSpy,
      dashboardSpy,
    ]
    for (const spy of allSpies) {
      expect(spy).toHaveBeenCalledTimes(1)
    }

    // Advance 30s while WS is connected: zero additional polls
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000)
    })
    for (const spy of allSpies) {
      expect(spy).toHaveBeenCalledTimes(1)
    }

    // Transition to reconnecting -> timers restart reactively without remount
    act(() => {
      useUiStore.setState({ wsState: 'reconnecting' })
    })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(
        Math.max(
          DEPLOYMENT_POLL_INTERVAL_MS,
          SCHEDULER_POLL_INTERVAL_MS,
          SESSION_LOGS_POLL_INTERVAL_MS,
          SESSIONS_POLL_INTERVAL_MS,
          DASHBOARD_POLL_INTERVAL_MS,
        ) + 500,
      )
    })

    for (const spy of allSpies) {
      expect(spy.mock.calls.length).toBeGreaterThan(1)
    }
  })

  it('preserves explicit caller QueryOverrides.refetchInterval precedence over wsState', async () => {
    vi.useFakeTimers()
    useUiStore.setState({ wsState: 'connected' })

    const deploymentsSpy = vi.spyOn(api, 'getDeployments').mockResolvedValue({ items: [], total: 0 })
    const tasksSpy = vi.spyOn(api, 'getTasks').mockResolvedValue({ items: [], total: 0 })

    const wrapper = createHookWrapper()
    renderHook(
      () => {
        useDeployments({ refetchInterval: 2_000 })
        useTasks(undefined, { refetchInterval: false })
      },
      { wrapper },
    )

    await act(async () => {
      await vi.advanceTimersByTimeAsync(50)
    })
    expect(deploymentsSpy).toHaveBeenCalledTimes(1)
    expect(tasksSpy).toHaveBeenCalledTimes(1)

    // Connected: explicit 2_000 override still polls
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_500)
    })
    expect(deploymentsSpy.mock.calls.length).toBeGreaterThanOrEqual(3)

    // Disconnected: explicit false override stays paused
    act(() => {
      useUiStore.setState({ wsState: 'disconnected' })
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000)
    })
    expect(tasksSpy).toHaveBeenCalledTimes(1)
  })

  it('keeps useHealth (30s) and useSessionMetrics (15s) polling normally while WebSocket is connected', async () => {
    vi.useFakeTimers()
    useUiStore.setState({ wsState: 'connected' })

    const healthSpy = vi
      .spyOn(api, 'getHealth')
      .mockResolvedValue({
        status: 'ok',
        version: '0.9.0',
        provider: 'mock',
        colab_allow_allocate: false,
      })
    const metricsSpy = vi.spyOn(api, 'getSessionMetrics').mockResolvedValue({
      source: 'mock',
      sampled_at: '2026-01-01T00:00:00Z',
      gpu_name: 'NVIDIA L4',
      vram_total_mib: 23034,
      vram_used_mib: 4096,
      gpu_percent: 25,
      cpu_percent: 15,
      memory_percent: 30,
      disk_percent: 20,
    })

    const wrapper = createHookWrapper()
    renderHook(
      () => {
        useHealth()
        useSessionMetrics('sess_pilot_01')
      },
      { wrapper },
    )

    await act(async () => {
      await vi.advanceTimersByTimeAsync(50)
    })
    expect(healthSpy).toHaveBeenCalledTimes(1)
    expect(metricsSpy).toHaveBeenCalledTimes(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(HEALTH_POLL_INTERVAL_MS + 500)
    })
    expect(healthSpy.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(metricsSpy.mock.calls.length).toBeGreaterThanOrEqual(3)
  })
})

describe('useInvalidatingMutation', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  function createMutationWrapper(qc: QueryClient) {
    return function Wrapper({ children }: { children: React.ReactNode }) {
      return React.createElement(QueryClientProvider, { client: qc }, children)
    }
  }

  it('is kept internal and not re-exported from the public hooks barrel', () => {
    expect('useInvalidatingMutation' in hooksBarrel).toBe(false)
  })

  it('invokes cache sync before options.onSuccess without awaiting async invalidation', async () => {
    const qc = createPopulatedQueryClient()
    const events: string[] = []
    let resolveSync: (() => void) | undefined

    const { result } = renderHook(
      () =>
        useInvalidatingMutation(
          async (input: string) => `result:${input}`,
          (queryClient, data) => {
            events.push(`sync:${data}`)
            expect(queryClient).toBe(qc)
            return new Promise<void>((resolve) => {
              resolveSync = () => {
                events.push('sync:resolved')
                resolve()
              }
            })
          },
          {
            onSuccess: (data) => {
              events.push(`onSuccess:${data}`)
            },
          },
        ),
      { wrapper: createMutationWrapper(qc) },
    )

    await act(async () => {
      await result.current.mutateAsync('alpha')
    })

    // onSuccess must have run right after syncCache started, before the deferred promise resolved
    expect(events).toEqual(['sync:result:alpha', 'onSuccess:result:alpha'])

    resolveSync?.()
    expect(events).toEqual(['sync:result:alpha', 'onSuccess:result:alpha', 'sync:resolved'])
  })

  it('runs setQueryData before invalidation in migrated cache-updating hooks', async () => {
    const qc = createPopulatedQueryClient()
    const updatedSettings = {
      policy: {
        priority: [{ gpu: 'A100' as const, min_vram_mib: 40960 }],
        min_vram_mib: 40960,
        max_cu_per_hour: 15,
        max_wait_seconds: 3600,
        retry: {
          initial_seconds: 10,
          cap_seconds: 300,
          multiplier: 2,
          jitter_fraction: 0.1,
        },
      },
      max_concurrent_requests: 1 as const,
      max_sessions: 1 as const,
      run_minutes: 180,
      max_session_cu: 40,
      reserve_cu: 50,
      claim_minutes: 15,
      release_on_deploy_failure: true,
    }
    vi.spyOn(api, 'updateSettings').mockResolvedValue(updatedSettings)

    const order: string[] = []
    const origSetQueryData = qc.setQueryData.bind(qc)
    const origInvalidateQueries = qc.invalidateQueries.bind(qc)
    vi.spyOn(qc, 'setQueryData').mockImplementation(((...args: Parameters<typeof qc.setQueryData>) => {
      order.push('setQueryData')
      return origSetQueryData(...args)
    }) as typeof qc.setQueryData)
    vi.spyOn(qc, 'invalidateQueries').mockImplementation(
      ((...args: Parameters<typeof qc.invalidateQueries>) => {
        order.push('invalidateQueries')
        return origInvalidateQueries(...args)
      }) as typeof qc.invalidateQueries,
    )

    const onSuccess = vi.fn(() => {
      order.push('onSuccess')
    })

    const { result } = renderHook(() => useUpdateSettings({ onSuccess }), {
      wrapper: createMutationWrapper(qc),
    })

    await act(async () => {
      await result.current.mutateAsync(updatedSettings)
    })

    expect(order).toEqual(['setQueryData', 'invalidateQueries', 'onSuccess'])
    expect(qc.getQueryData(queryKeys.settings)).toEqual(updatedSettings)
    expect(isInvalidated(qc, queryKeys.settings)).toBe(true)
  })

  it('forwards the full TanStack Query v5 onSuccess argument tuple and passes through onMutate/onSettled', async () => {
    const qc = createPopulatedQueryClient()
    const onMutate = vi.fn(() => ({ optimisticTag: 'ctx-123' }))
    const onSuccess = vi.fn()
    const onSettled = vi.fn()

    const { result } = renderHook(
      () =>
        useInvalidatingMutation(
          async (vars: { id: string }) => ({ ok: true, id: vars.id }),
          (queryClient) => invalidateTaskState(queryClient),
          {
            onMutate,
            onSuccess,
            onSettled,
          },
        ),
      { wrapper: createMutationWrapper(qc) },
    )

    const variables = { id: 'task-42' }
    await act(async () => {
      await result.current.mutateAsync(variables)
    })

    expect(onMutate).toHaveBeenCalledTimes(1)
    expect(onSuccess).toHaveBeenCalledTimes(1)
    const [data, forwardedVars, onMutateResult, context] = onSuccess.mock.calls[0]
    expect(data).toEqual({ ok: true, id: 'task-42' })
    expect(forwardedVars).toBe(variables)
    expect(onMutateResult).toEqual({ optimisticTag: 'ctx-123' })
    expect(context).toEqual(expect.objectContaining({ client: qc }))
    expect(onSettled).toHaveBeenCalledTimes(1)
    expect(isInvalidated(qc, queryKeys.tasks)).toBe(true)
  })

  it('preserves onError and onSettled on failure without invoking syncCache', async () => {
    const qc = createPopulatedQueryClient()
    const syncCache = vi.fn()
    const onSuccess = vi.fn()
    const onError = vi.fn()
    const onSettled = vi.fn()
    const boom = new Error('mutation failed')

    const { result } = renderHook(
      () =>
        useInvalidatingMutation(
          async () => {
            throw boom
          },
          syncCache,
          { onSuccess, onError, onSettled },
        ),
      { wrapper: createMutationWrapper(qc) },
    )

    await act(async () => {
      await expect(result.current.mutateAsync()).rejects.toThrow('mutation failed')
    })

    expect(syncCache).not.toHaveBeenCalled()
    expect(onSuccess).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError.mock.calls[0][0]).toBe(boom)
    expect(onSettled).toHaveBeenCalledTimes(1)
  })

  it('handles options === undefined cleanly', async () => {
    const qc = createPopulatedQueryClient()
    const { result } = renderHook(
      () =>
        useInvalidatingMutation(
          async () => ({ ok: true }),
          (queryClient) => invalidatePasskeys(queryClient),
        ),
      { wrapper: createMutationWrapper(qc) },
    )

    await act(async () => {
      await expect(result.current.mutateAsync()).resolves.toEqual({ ok: true })
    })

    expect(isInvalidated(qc, queryKeys.passkeys)).toBe(true)
  })
})

describe('useWsAwareQuery', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    useUiStore.setState({ wsState: 'disconnected' })
  })

  function createQueryWrapper() {
    const qc = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    })
    return function Wrapper({ children }: { children: React.ReactNode }) {
      return React.createElement(QueryClientProvider, { client: qc }, children)
    }
  }

  it('is kept internal and not re-exported from the public hooks barrel', () => {
    expect('useWsAwareQuery' in hooksBarrel).toBe(false)
  })

  it('pauses polling while WebSocket is connected and resumes with fallback interval on reconnect', async () => {
    vi.useFakeTimers()
    useUiStore.setState({ wsState: 'connected' })

    const queryFn = vi.fn().mockResolvedValue({ count: 1 })
    const baseOptions = queryOptions({
      queryKey: ['ws-aware-test', 'pause-resume'] as const,
      queryFn,
      refetchInterval: 3_000,
    })

    renderHook(() => useWsAwareQuery(baseOptions, 3_000), { wrapper: createQueryWrapper() })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(50)
    })
    expect(queryFn).toHaveBeenCalledTimes(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000)
    })
    expect(queryFn).toHaveBeenCalledTimes(1)

    act(() => {
      useUiStore.setState({ wsState: 'reconnecting' })
    })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_500)
    })
    expect(queryFn.mock.calls.length).toBeGreaterThan(1)
  })

  it('honors explicit refetchInterval and enabled overrides over base options and wsState', async () => {
    vi.useFakeTimers()
    useUiStore.setState({ wsState: 'connected' })

    const forcedPollFn = vi.fn().mockResolvedValue({ ok: true })
    const disabledFn = vi.fn().mockResolvedValue({ ok: true })
    const pausedPollFn = vi.fn().mockResolvedValue({ ok: true })

    renderHook(
      () => {
        useWsAwareQuery(
          queryOptions({
            queryKey: ['ws-aware-test', 'forced-poll'] as const,
            queryFn: forcedPollFn,
            refetchInterval: 10_000,
          }),
          10_000,
          { refetchInterval: 1_500 },
        )
        useWsAwareQuery(
          queryOptions({
            queryKey: ['ws-aware-test', 'disabled'] as const,
            queryFn: disabledFn,
            enabled: true,
          }),
          2_000,
          { enabled: false },
        )
        useWsAwareQuery(
          queryOptions({
            queryKey: ['ws-aware-test', 'paused-poll'] as const,
            queryFn: pausedPollFn,
          }),
          2_000,
          { refetchInterval: false },
        )
      },
      { wrapper: createQueryWrapper() },
    )

    await act(async () => {
      await vi.advanceTimersByTimeAsync(50)
    })
    expect(forcedPollFn).toHaveBeenCalledTimes(1)
    expect(disabledFn).toHaveBeenCalledTimes(0)
    expect(pausedPollFn).toHaveBeenCalledTimes(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_500)
    })
    expect(forcedPollFn.mock.calls.length).toBeGreaterThanOrEqual(3)
    expect(disabledFn).toHaveBeenCalledTimes(0)

    act(() => {
      useUiStore.setState({ wsState: 'disconnected' })
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000)
    })
    expect(pausedPollFn).toHaveBeenCalledTimes(1)
  })

  it('gates fallback polling using conditional refetchWhen predicate', async () => {
    vi.useFakeTimers()
    useUiStore.setState({ wsState: 'disconnected' })

    const activeQueryFn = vi.fn().mockResolvedValue({ active: true })
    const idleQueryFn = vi.fn().mockResolvedValue({ active: false })

    renderHook(
      () => {
        useWsAwareQuery(
          queryOptions({
            queryKey: ['ws-aware-test', 'conditional-active'] as const,
            queryFn: activeQueryFn,
          }),
          2_000,
          { refetchWhen: (data) => data?.active === true },
        )
        useWsAwareQuery(
          queryOptions({
            queryKey: ['ws-aware-test', 'conditional-idle'] as const,
            queryFn: idleQueryFn,
          }),
          2_000,
          { refetchWhen: (data) => data?.active === true },
        )
      },
      { wrapper: createQueryWrapper() },
    )

    await act(async () => {
      await vi.advanceTimersByTimeAsync(50)
    })
    expect(activeQueryFn).toHaveBeenCalledTimes(1)
    expect(idleQueryFn).toHaveBeenCalledTimes(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000)
    })
    expect(activeQueryFn.mock.calls.length).toBeGreaterThanOrEqual(3)
    expect(idleQueryFn).toHaveBeenCalledTimes(1)
  })
})
