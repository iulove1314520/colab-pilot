import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import openApiRaw from '../../../contracts/openapi.json?raw'
import { ApiError, apiRequest } from '@/api/client'
import { api } from '@/api/endpoints'
import { realtimeClient } from '@/api/wsClient'
import { DeployConfigPanel } from '@/components/deploy/DeployConfigPanel'
import { DeploymentProgressPanel } from '@/components/deploy/DeploymentProgressPanel'
import { DailyScheduleStatusPanel } from '@/components/scheduler/DailyScheduleStatusPanel'
import { PreflightResultCard } from '@/components/scheduler/PreflightResultCard'
import { TaskDiagnosticsBody } from '@/components/scheduler/TaskDiagnosticsBody'
import {
  DEFAULT_ERROR_LABEL,
  ERROR_CODE_LABELS,
  WS_EVENT_LABELS,
} from '@/lib/domainLabels'
import { getErrorMessage } from '@/lib/utils'
import { useAuthStore } from '@/stores/authStore'
import { useUiStore } from '@/stores/uiStore'
import type {
  AutoSchedule,
  Deployment,
  DeploymentPlan,
  ErrorCode,
  PluginSchema,
  Preflight,
  Task,
  WsEventFrame,
} from '@/types/api'

const openApi = JSON.parse(openApiRaw) as {
  components: {
    schemas: {
      ErrorCode: { enum: ErrorCode[] }
    }
  }
}

function renderWithProviders(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('API error translation and getErrorMessage parity', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    useAuthStore.setState({ operatorToken: '', authenticated: false })
  })

  it('translates every OpenAPI ErrorCode in apiRequest while preserving ApiError.code', async () => {
    const allCodes = openApi.components.schemas.ErrorCode.enum

    for (const code of allCodes) {
      const retryAfter = code === 'rate_limited' ? 42 : null
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code,
            message: code,
            request_id: `req_${code}`,
            retry_after_seconds: retryAfter,
          }),
          {
            status: code === 'rate_limited' ? 429 : 400,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      )

      let caught: unknown
      try {
        await apiRequest('/test-error')
      } catch (err) {
        caught = err
      }

      expect(caught).toBeInstanceOf(ApiError)
      const apiErr = caught as ApiError
      expect(apiErr.code).toBe(code)
      expect(apiErr.message).toContain(ERROR_CODE_LABELS[code])
      expect(apiErr.message).not.toBe(code)
      expect(apiErr.message).not.toMatch(/[a-z]+_[a-z]+/)
      if (code === 'rate_limited') {
        expect(apiErr.retryAfterSeconds).toBe(42)
        expect(apiErr.message).toContain('42 秒')
      }
    }
  })

  it('translates ApiError and raw ErrorCode strings in getErrorMessage', () => {
    expect(getErrorMessage(new ApiError('low_balance', 402, 'low_balance'))).toBe(
      ERROR_CODE_LABELS.low_balance,
    )
    expect(getErrorMessage(new ApiError('rate_limited', 429, 'rate_limited', null, 15))).toBe(
      `${ERROR_CODE_LABELS.rate_limited}（约 15 秒后可重试）`,
    )
    expect(getErrorMessage(new Error('auth_expired'))).toBe(ERROR_CODE_LABELS.auth_expired)
    expect(getErrorMessage(new Error('future_backend_code'))).toBe(DEFAULT_ERROR_LABEL)
    expect(getErrorMessage(new Error('自定义中文错误提示'))).toBe('自定义中文错误提示')
    expect(getErrorMessage(null)).toBeUndefined()
  })
})

describe('WebSocket notification label translation', () => {
  beforeEach(() => {
    useUiStore.setState({ notifications: [] })
  })

  afterEach(() => {
    realtimeClient.disconnect()
    vi.restoreAllMocks()
  })

  it('pushes plain Chinese notification bodies without raw task.*, session.*, or deployment.* tokens', () => {
    const qc = new QueryClient()
    const clientInternals = realtimeClient as unknown as {
      queryClient: QueryClient | null
      lastSequence: number | null
      handleEvent: (event: WsEventFrame) => void
    }
    clientInternals.queryClient = qc
    clientInternals.lastSequence = 0

    const events: WsEventFrame[] = [
      {
        sequence: 1,
        type: 'task.started',
        resource_id: 'task_1',
        request_id: null,
        log: null,
        at: '2026-01-01T00:00:01Z',
      },
      {
        sequence: 2,
        type: 'task.failed',
        resource_id: 'task_1',
        request_id: null,
        log: null,
        at: '2026-01-01T00:00:02Z',
      },
      {
        sequence: 3,
        type: 'session.disconnected',
        resource_id: 'sess_1',
        request_id: null,
        log: null,
        at: '2026-01-01T00:00:03Z',
      },
      {
        sequence: 4,
        type: 'deployment.failed',
        resource_id: 'dep_1',
        request_id: null,
        log: null,
        at: '2026-01-01T00:00:04Z',
      },
    ]

    for (const ev of events) {
      clientInternals.handleEvent(ev)
    }

    const notifications = useUiStore.getState().notifications
    expect(notifications).toHaveLength(4)

    for (const n of notifications) {
      expect(n.body).not.toMatch(/\b(task|session|deployment)\.[a-z_]+\b/)
      expect(n.body).toMatch(/[\u4e00-\u9fff]/)
    }

    const bodies = notifications.map((n) => n.body)
    expect(bodies).toContain(`任务 task_1：${WS_EVENT_LABELS['task.started']}`)
    expect(bodies).toContain(`任务 task_1：${WS_EVENT_LABELS['task.failed']}`)
    expect(bodies).toContain(`实例 sess_1：${WS_EVENT_LABELS['session.disconnected']}`)
    expect(bodies).toContain(`部署 dep_1：${WS_EVENT_LABELS['deployment.failed']}`)
  })

  it('dispatches all 13 notifiable event types across task, session, deployment, and account domains with exact fields', () => {
    const qc = new QueryClient()
    const clientInternals = realtimeClient as unknown as {
      queryClient: QueryClient | null
      lastSequence: number | null
      handleEvent: (event: WsEventFrame) => void
    }
    clientInternals.queryClient = qc
    clientInternals.lastSequence = 0

    const cases: Array<{
      event: WsEventFrame
      expectedTitle: string
      expectedBody: string
      expectedSeverity: 'info' | 'warn' | 'error'
    }> = [
      {
        event: {
          sequence: 1,
          type: 'task.started',
          resource_id: 't1',
          request_id: null,
          log: null,
          at: '2026-01-01T00:00:01Z',
        },
        expectedTitle: 'GPU 调度已开始',
        expectedBody: `任务 t1：${WS_EVENT_LABELS['task.started']}`,
        expectedSeverity: 'info',
      },
      {
        event: {
          sequence: 2,
          type: 'task.succeeded',
          resource_id: 't2',
          request_id: null,
          log: null,
          at: '2026-01-01T00:00:02Z',
        },
        expectedTitle: 'GPU 调度申请成功',
        expectedBody: `任务 t2：${WS_EVENT_LABELS['task.succeeded']}`,
        expectedSeverity: 'info',
      },
      {
        event: {
          sequence: 3,
          type: 'task.timed_out',
          resource_id: 't3',
          request_id: null,
          log: null,
          at: '2026-01-01T00:00:03Z',
        },
        expectedTitle: 'GPU 调度等待超时',
        expectedBody: `任务 t3：${WS_EVENT_LABELS['task.timed_out']}`,
        expectedSeverity: 'warn',
      },
      {
        event: {
          sequence: 4,
          type: 'task.failed',
          resource_id: 't4',
          request_id: null,
          log: null,
          at: '2026-01-01T00:00:04Z',
        },
        expectedTitle: 'GPU 调度失败',
        expectedBody: `任务 t4：${WS_EVENT_LABELS['task.failed']}`,
        expectedSeverity: 'error',
      },
      {
        event: {
          sequence: 5,
          type: 'session.stopping',
          resource_id: 's1',
          request_id: null,
          log: null,
          at: '2026-01-01T00:00:05Z',
        },
        expectedTitle: '运行实例正在停止',
        expectedBody: `实例 s1：${WS_EVENT_LABELS['session.stopping']}`,
        expectedSeverity: 'info',
      },
      {
        event: {
          sequence: 6,
          type: 'session.disconnected',
          resource_id: 's2',
          request_id: null,
          log: null,
          at: '2026-01-01T00:00:06Z',
        },
        expectedTitle: '运行实例连接断开',
        expectedBody: `实例 s2：${WS_EVENT_LABELS['session.disconnected']}`,
        expectedSeverity: 'warn',
      },
      {
        event: {
          sequence: 7,
          type: 'session.released',
          resource_id: 's3',
          request_id: null,
          log: null,
          at: '2026-01-01T00:00:07Z',
        },
        expectedTitle: '运行实例已释放',
        expectedBody: `实例 s3：${WS_EVENT_LABELS['session.released']}`,
        expectedSeverity: 'info',
      },
      {
        event: {
          sequence: 8,
          type: 'deployment.started',
          resource_id: 'd1',
          request_id: null,
          log: null,
          at: '2026-01-01T00:00:08Z',
        },
        expectedTitle: '应用部署已开始',
        expectedBody: `部署 d1：${WS_EVENT_LABELS['deployment.started']}`,
        expectedSeverity: 'info',
      },
      {
        event: {
          sequence: 9,
          type: 'deployment.succeeded',
          resource_id: 'd2',
          request_id: null,
          log: null,
          at: '2026-01-01T00:00:09Z',
        },
        expectedTitle: '应用部署完成',
        expectedBody: `部署 d2：${WS_EVENT_LABELS['deployment.succeeded']}`,
        expectedSeverity: 'info',
      },
      {
        event: {
          sequence: 10,
          type: 'deployment.cancelled',
          resource_id: 'd3',
          request_id: null,
          log: null,
          at: '2026-01-01T00:00:10Z',
        },
        expectedTitle: '应用部署已取消',
        expectedBody: `部署 d3：${WS_EVENT_LABELS['deployment.cancelled']}`,
        expectedSeverity: 'warn',
      },
      {
        event: {
          sequence: 11,
          type: 'deployment.failed',
          resource_id: 'd4',
          request_id: null,
          log: null,
          at: '2026-01-01T00:00:11Z',
        },
        expectedTitle: '应用部署失败',
        expectedBody: `部署 d4：${WS_EVENT_LABELS['deployment.failed']}`,
        expectedSeverity: 'error',
      },
      {
        event: {
          sequence: 12,
          type: 'account.low_balance',
          resource_id: 'acc_1',
          request_id: null,
          log: null,
          at: '2026-01-01T00:00:12Z',
        },
        expectedTitle: '账号 CU 余额偏低',
        expectedBody: '账号 acc_1 余额低于保护阈值',
        expectedSeverity: 'warn',
      },
      {
        event: {
          sequence: 13,
          type: 'account.auth_expired',
          resource_id: 'acc_2',
          request_id: null,
          log: null,
          at: '2026-01-01T00:00:13Z',
        },
        expectedTitle: 'Google 授权已过期',
        expectedBody: '账号 acc_2 需要重新完成 Google OAuth 授权',
        expectedSeverity: 'error',
      },
    ]

    for (const c of cases) {
      clientInternals.handleEvent(c.event)
    }

    // Non-notifiable events in the same domains should not push notifications
    const nonNotifiable: WsEventFrame[] = [
      {
        sequence: 14,
        type: 'task.updated',
        resource_id: 't1',
        request_id: null,
        log: null,
        at: '2026-01-01T00:00:14Z',
      },
      {
        sequence: 15,
        type: 'session.updated',
        resource_id: 's1',
        request_id: null,
        log: null,
        at: '2026-01-01T00:00:15Z',
      },
      {
        sequence: 16,
        type: 'deployment.updated',
        resource_id: 'd1',
        request_id: null,
        log: null,
        at: '2026-01-01T00:00:16Z',
      },
    ]
    for (const ev of nonNotifiable) {
      clientInternals.handleEvent(ev)
    }

    const notifications = useUiStore.getState().notifications
    expect(notifications).toHaveLength(cases.length)

    for (const c of cases) {
      const match = notifications.find((n) => n.id === `ws-${c.event.sequence}`)
      expect(match).toEqual({
        id: `ws-${c.event.sequence}`,
        title: c.expectedTitle,
        body: c.expectedBody,
        severity: c.expectedSeverity,
        createdAt: c.event.at,
        read: false,
      })
    }
  })

  it('formats notification bodies cleanly when resource_id is null across all four domains', () => {
    const qc = new QueryClient()
    const clientInternals = realtimeClient as unknown as {
      queryClient: QueryClient | null
      lastSequence: number | null
      handleEvent: (event: WsEventFrame) => void
    }
    clientInternals.queryClient = qc
    clientInternals.lastSequence = 0

    const nullIdEvents: Array<{ event: WsEventFrame; expectedBody: string }> = [
      {
        event: {
          sequence: 1,
          type: 'task.succeeded',
          resource_id: null,
          request_id: null,
          log: null,
          at: '2026-01-01T00:00:01Z',
        },
        expectedBody: WS_EVENT_LABELS['task.succeeded'],
      },
      {
        event: {
          sequence: 2,
          type: 'session.released',
          resource_id: null,
          request_id: null,
          log: null,
          at: '2026-01-01T00:00:02Z',
        },
        expectedBody: WS_EVENT_LABELS['session.released'],
      },
      {
        event: {
          sequence: 3,
          type: 'deployment.succeeded',
          resource_id: null,
          request_id: null,
          log: null,
          at: '2026-01-01T00:00:03Z',
        },
        expectedBody: WS_EVENT_LABELS['deployment.succeeded'],
      },
      {
        event: {
          sequence: 4,
          type: 'account.low_balance',
          resource_id: null,
          request_id: null,
          log: null,
          at: '2026-01-01T00:00:04Z',
        },
        expectedBody: '账号  余额低于保护阈值',
      },
      {
        event: {
          sequence: 5,
          type: 'account.auth_expired',
          resource_id: null,
          request_id: null,
          log: null,
          at: '2026-01-01T00:00:05Z',
        },
        expectedBody: '账号  需要重新完成 Google OAuth 授权',
      },
    ]

    for (const item of nullIdEvents) {
      clientInternals.handleEvent(item.event)
    }

    const notifications = useUiStore.getState().notifications
    expect(notifications).toHaveLength(nullIdEvents.length)
    for (const item of nullIdEvents) {
      const match = notifications.find((n) => n.id === `ws-${item.event.sequence}`)
      expect(match?.body).toBe(item.expectedBody)
    }
  })
})

describe('Domain UI panels translate ErrorCode fields without raw tokens', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('renders Chinese blocker labels in PreflightResultCard', () => {
    const preflight: Preflight = {
      allowed: false,
      provider: 'colab',
      account_id: 'acc_primary',
      checked_at: '2026-01-01T00:00:00Z',
      blockers: ['low_balance', 'rate_limited'],
      balance_cu: 1.5,
      reserve_cu: 5,
      budget_cu: 0,
      run_minutes: 60,
      claim_minutes: 15,
      retry_at: null,
      candidates: [
        {
          gpu: 'A100',
          min_vram_mib: 40000,
          blockers: ['rate_unknown'],
          rate: { source: 'unavailable', cu_per_hour: null, observed_at: null },
          affordable_seconds: null,
          projected_cu: null,
        },
      ],
    }

    renderWithProviders(<PreflightResultCard result={preflight} />)

    expect(screen.getByText(new RegExp(ERROR_CODE_LABELS.low_balance))).toBeInTheDocument()
    expect(screen.getByText(new RegExp(ERROR_CODE_LABELS.rate_limited))).toBeInTheDocument()
    expect(screen.getByText(new RegExp(ERROR_CODE_LABELS.rate_unknown))).toBeInTheDocument()
    expect(screen.queryByText(/low_balance|rate_limited|rate_unknown/)).not.toBeInTheDocument()
  })

  it('renders Chinese blocker labels in DeployConfigPanel', () => {
    const schema: PluginSchema = {
      kind: 'minimax_h3',
      source: 'pilot',
      deployable: false,
      can_save: true,
      needs: [],
      parameters_schema: { type: 'object', properties: {} },
    }
    const plan: DeploymentPlan = {
      kind: 'minimax_h3',
      deployable: false,
      simulation_only: true,
      blockers: ['plugin_untrusted', 'unsupported'],
      required_files: [],
      services: [],
      skipped_stages: [],
    }

    renderWithProviders(
      <DeployConfigPanel
        activeSchema={schema}
        activePilotSessions={[]}
        selectedSessionId=""
        selectedSession={null}
        matchingTemplates={[]}
        selectedTemplateId=""
        selectedTemplate={null}
        isCustomMode={true}
        isDirty={false}
        dirtyKeys={new Set()}
        templatePlan={plan}
        draftName=""
        formValues={{}}
        formErrors={{}}
        isMockProvider={true}
        isSavingTemplate={false}
        isUpdatingTemplate={false}
        isClaimingSession={false}
        isDeploying={false}
        onSelectSession={vi.fn()}
        onSelectTemplate={vi.fn()}
        onResetToSaved={vi.fn()}
        onDraftNameChange={vi.fn()}
        onFormValuesChange={vi.fn()}
        onSaveAsNewTemplate={vi.fn()}
        onUpdateTemplate={vi.fn()}
        onClaimSession={vi.fn()}
        onDeploy={vi.fn()}
      />,
    )

    expect(screen.getByText(new RegExp(ERROR_CODE_LABELS.plugin_untrusted))).toBeInTheDocument()
    expect(screen.getByText(new RegExp(ERROR_CODE_LABELS.unsupported))).toBeInTheDocument()
    expect(screen.queryByText(/plugin_untrusted|unsupported/)).not.toBeInTheDocument()
  })

  it('renders Chinese error labels for task.error and attempt.error in TaskDiagnosticsBody', async () => {
    vi.spyOn(api, 'getTaskLogs').mockResolvedValue({ items: [], total: 0 })
    vi.spyOn(api, 'getTaskAttempts').mockResolvedValue({
      items: [
        {
          id: 'att_1',
          task_id: 'task_1',
          number: 1,
          gpu: 'A100',
          status: 'failed',
          error: 'hardware_mismatch',
          started_at: '2026-01-01T00:00:00Z',
          finished_at: '2026-01-01T00:01:00Z',
          next_attempt_at: null,
          allocated_gpu: 'T4',
          vram_mib: 15360,
          observed_count: null,
        },
      ],
      total: 1,
    })

    const task: Task = {
      id: 'task_1',
      account_id: 'acc_1',
      policy: {
        priority: [{ gpu: 'A100', min_vram_mib: 40000 }],
        min_vram_mib: 40000,
        max_cu_per_hour: null,
        max_wait_seconds: 3600,
        retry: { initial_seconds: 60, cap_seconds: 180, multiplier: 2, jitter_fraction: 0.2 },
      },
      template_id: null,
      status: 'failed',
      created_at: '2026-01-01T00:00:00Z',
      deadline: '2026-01-01T01:00:00Z',
      next_attempt_at: null,
      attempts: 1,
      current_gpu: 'A100',
      session_id: null,
      error: 'rate_exceeded',
      finished_at: '2026-01-01T00:01:00Z',
    }

    renderWithProviders(<TaskDiagnosticsBody task={task} isTaskInFlight={false} />)

    expect(await screen.findByText(ERROR_CODE_LABELS.rate_exceeded)).toBeInTheDocument()
    expect(await screen.findByText(ERROR_CODE_LABELS.hardware_mismatch)).toBeInTheDocument()
    expect(screen.queryByText(/rate_exceeded|hardware_mismatch/)).not.toBeInTheDocument()
  })

  it('renders Chinese error labels in DailyScheduleStatusPanel and DeploymentProgressPanel', async () => {
    vi.spyOn(api, 'getDeploymentLogs').mockResolvedValue({ items: [], total: 0 })

    const schedule: AutoSchedule = {
      enabled: true,
      timezone: 'Asia/Taipei',
      start_time: '02:00',
      end_time: '08:00',
      weekdays: [1, 2, 3, 4, 5],
      policy: null,
      template_id: null,
      active_now: false,
      current_window_start: null,
      current_window_end: null,
      next_window_start: '2026-01-02T02:00:00Z',
      next_window_end: '2026-01-02T08:00:00Z',
      last_triggered_at: '2026-01-01T02:00:00Z',
      last_window_key: '2026-01-01',
      last_checked_at: '2026-01-01T02:00:00Z',
      last_outcome: 'skipped_blocked',
      last_task_id: null,
      last_error: 'auth_expired',
      updated_at: '2026-01-01T02:00:00Z',
    }

    const deployment: Deployment = {
      id: 'dep_failed_1',
      session_id: 'sess_1',
      template_id: 'tpl_comfyui',
      configuration: {
        name: 'ComfyUI Default',
        kind: 'comfyui',
        parameters: {},
        plugin: null,
      },
      status: 'failed',
      stages: [],
      error: 'deployment_failed',
      created_at: '2026-01-01T00:00:00Z',
      finished_at: '2026-01-01T00:05:00Z',
    }

    renderWithProviders(
      <>
        <DailyScheduleStatusPanel
          schedule={schedule}
          enabled={true}
          activePrefill={null}
          onToggleEnabled={vi.fn()}
          onDismissPrefill={vi.fn()}
          onResetToServer={vi.fn()}
        />
        <DeploymentProgressPanel
          deployment={deployment}
          isDeploymentActive={false}
          isCancelling={false}
          isRedeploying={false}
          onCancel={vi.fn()}
          onRedeploy={vi.fn()}
        />
      </>,
    )

    expect(screen.getByText(new RegExp(ERROR_CODE_LABELS.auth_expired))).toBeInTheDocument()
    expect(screen.getByText(ERROR_CODE_LABELS.deployment_failed)).toBeInTheDocument()
    expect(screen.queryByText(/auth_expired|deployment_failed/)).not.toBeInTheDocument()
  })
})
