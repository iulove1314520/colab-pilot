import { ApiError, apiRequest } from './client'
import type {
  Account,
  Ack,
  AdjustWaitRequest,
  AnalyticsGroupBy,
  AnalyticsMetric,
  AttemptRecord,
  AuthSessionStatus,
  AutoSchedule,
  AutoScheduleInput,
  Bucket,
  Dashboard,
  DeployRequest,
  Deployment,
  DeploymentPlan,
  RedeployRequest,
  ExtendRequest,
  Gpu,
  Hardware,
  Health,
  HistoryItem,
  Kind,
  Log,
  Metrics,
  OAuthExchangeRequest,
  OAuthStartResponse,
  Page,
  PasskeySummary,
  PluginSchema,
  Preflight,
  ScheduleRequest,
  Session,
  Settings,
  Task, TaskState,
  Telegram,
  Template,
  TemplateInput,
  ToggleRequest,
  WebAuthnOptionsJson,
} from '@/types/api'

export const queryKeys = {
  passkeys: ['auth-passkeys'] as const,
  health: ['system-health'] as const,
  dashboard: ['dashboard'] as const,
  accounts: ['accounts'] as const,
  gpus: (accountId?: string) => ['gpus', accountId ?? 'all'] as const,
  autoSchedule: ['scheduler-schedule'] as const,
  tasks: ['scheduler-tasks'] as const,
  taskLogs: (id: string) => ['scheduler-task-logs', id] as const,
  taskAttemptsAll: ['scheduler-task-attempts'] as const,
  taskAttempts: (id: string, limit = 20, offset = 0) =>
    ['scheduler-task-attempts', id, limit, offset] as const,
  sessions: ['sessions'] as const,
  sessionMetrics: (id: string) => ['session-metrics', id] as const,
  sessionLogs: (id: string) => ['session-logs', id] as const,
  pluginSchemas: (kind?: Kind) => ['plugin-schemas', kind ?? 'all'] as const,
  templates: ['templates'] as const,
  templatePlanAll: ['template-plan'] as const,
  templatePlan: (id: string) => ['template-plan', id] as const,
  deployments: ['deployments'] as const,
  lastDeployment: ['deployments-last'] as const,
  deploymentLogs: (id: string) => ['deployment-logs', id] as const,
  historyAll: ['history'] as const,
  history: (params: Record<string, unknown>) => ['history', params] as const,
  analytics: (
    groupBy: AnalyticsGroupBy,
    from?: string,
    to?: string,
    extra?: {
      limit?: number
      offset?: number
      metric?: AnalyticsMetric
      timezone?: string
      gpu?: Gpu
    },
  ) =>
    [
      'analytics',
      groupBy,
      from ?? '',
      to ?? '',
      extra?.limit ?? '',
      extra?.offset ?? '',
      extra?.metric ?? '',
      extra?.timezone ?? '',
      extra?.gpu ?? '',
    ] as const,
  telegram: ['telegram'] as const,
  settings: ['settings'] as const,
}

export const api = {
  getAuthSession(): Promise<AuthSessionStatus> {
    return apiRequest<AuthSessionStatus>('/auth/session')
  },

  loginWithToken(token: string): Promise<AuthSessionStatus> {
    return apiRequest<AuthSessionStatus>('/auth/session/login', {
      method: 'POST',
      body: { token },
    })
  },

  logoutSession(): Promise<Ack> {
    return apiRequest<Ack>('/auth/session/logout', { method: 'POST' })
  },

  getPasskeyLoginOptions(): Promise<WebAuthnOptionsJson> {
    return apiRequest<WebAuthnOptionsJson>('/auth/passkey/login/options', {
      method: 'POST',
    })
  },

  verifyPasskeyLogin(credential: Record<string, unknown>): Promise<AuthSessionStatus> {
    return apiRequest<AuthSessionStatus>('/auth/passkey/login/verify', {
      method: 'POST',
      body: { credential },
    })
  },

  getPasskeyRegisterOptions(): Promise<WebAuthnOptionsJson> {
    return apiRequest<WebAuthnOptionsJson>('/auth/passkey/register/options', {
      method: 'POST',
    })
  },

  verifyPasskeyRegister(
    credential: Record<string, unknown>,
    label: string,
  ): Promise<PasskeySummary> {
    return apiRequest<PasskeySummary>('/auth/passkey/register/verify', {
      method: 'POST',
      body: { credential, label },
    })
  },

  getPasskeys(): Promise<Page<PasskeySummary>> {
    return apiRequest<Page<PasskeySummary>>('/auth/passkeys')
  },

  deletePasskey(id: string): Promise<Ack> {
    return apiRequest<Ack>(`/auth/passkeys/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
  },

  getHealth(): Promise<Health> {
    return apiRequest<Health>('/system/health')
  },

  getDashboard(): Promise<Dashboard> {
    return apiRequest<Dashboard>('/dashboard')
  },

  getAccounts(limit = 20, offset = 0): Promise<Page<Account>> {
    return apiRequest<Page<Account>>('/accounts', { query: { limit, offset } })
  },

  startGoogleOAuth(): Promise<OAuthStartResponse> {
    return apiRequest<OAuthStartResponse>('/auth/google/start', { method: 'POST' })
  },

  completeGoogleOAuth(body: OAuthExchangeRequest): Promise<Account> {
    return apiRequest<Account>('/auth/google/complete', { method: 'POST', body })
  },

  logoutAccount(id: string): Promise<Ack> {
    return apiRequest<Ack>(`/accounts/${id}/logout`, { method: 'POST' })
  },

  getGpus(accountId?: string): Promise<Page<Hardware>> {
    return apiRequest<Page<Hardware>>('/gpus', {
      query: { account_id: accountId },
    })
  },

  getPluginSchemas(params?: {
    kind?: Kind
    limit?: number
    offset?: number
  }): Promise<Page<PluginSchema>> {
    return apiRequest<Page<PluginSchema>>('/plugins/schemas', {
      query: {
        kind: params?.kind,
        limit: params?.limit,
        offset: params?.offset,
      },
    })
  },

  getAutoSchedule(): Promise<AutoSchedule> {
    return apiRequest<AutoSchedule>('/scheduler/schedule')
  },

  updateAutoSchedule(body: AutoScheduleInput, idempotencyKey?: string): Promise<AutoSchedule> {
    return apiRequest<AutoSchedule>('/scheduler/schedule', {
      method: 'PUT',
      body,
      idempotencyKey,
    })
  },

  getTasks(limit = 20, offset = 0): Promise<Page<Task>> {
    return apiRequest<Page<Task>>('/scheduler/tasks', { query: { limit, offset } })
  },

  getTaskLogs(id: string, limit = 100): Promise<Page<Log>> {
    return apiRequest<Page<Log>>(`/scheduler/tasks/${id}/logs`, { query: { limit } })
  },

  createTask(body: ScheduleRequest, idempotencyKey?: string): Promise<Task> {
    return apiRequest<Task>('/scheduler/tasks', {
      method: 'POST',
      body,
      idempotencyKey,
    })
  },

  /**
   * Read-only preflight check. Must use a separate Idempotency-Key from task submission.
   * Never creates a task or reserves a GPU.
   */
  preflightScheduler(body: ScheduleRequest, idempotencyKey?: string): Promise<Preflight> {
    return apiRequest<Preflight>('/scheduler/preflight', {
      method: 'POST',
      body,
      idempotencyKey,
    })
  },

  getTaskAttempts(id: string, limit = 20, offset = 0): Promise<Page<AttemptRecord>> {
    return apiRequest<Page<AttemptRecord>>(`/scheduler/tasks/${id}/attempts`, {
      query: { limit, offset },
    })
  },

  pauseTask(id: string): Promise<Task> {
    return apiRequest<Task>(`/scheduler/tasks/${id}/pause`, { method: 'POST' })
  },

  resumeTask(id: string): Promise<Task> {
    return apiRequest<Task>(`/scheduler/tasks/${id}/resume`, { method: 'POST' })
  },

  cancelTask(id: string): Promise<Task> {
    return apiRequest<Task>(`/scheduler/tasks/${id}/cancel`, { method: 'POST' })
  },

  adjustTaskWait(
    id: string,
    body: AdjustWaitRequest,
    idempotencyKey?: string,
  ): Promise<Task> {
    return apiRequest<Task>(`/scheduler/tasks/${id}/adjust-wait`, {
      method: 'POST',
      body,
      idempotencyKey,
    })
  },

  getSessions(limit = 20, offset = 0): Promise<Page<Session>> {
    return apiRequest<Page<Session>>('/sessions', { query: { limit, offset } })
  },

  getSessionMetrics(id: string): Promise<Metrics> {
    return apiRequest<Metrics>(`/sessions/${id}/metrics`)
  },

  getSessionLogs(id: string, limit = 100): Promise<Page<Log>> {
    return apiRequest<Page<Log>>(`/sessions/${id}/logs`, { query: { limit } })
  },

  claimSession(id: string): Promise<Session> {
    return apiRequest<Session>(`/sessions/${id}/claim`, { method: 'POST' })
  },

  extendSession(id: string, body: ExtendRequest): Promise<Session> {
    return apiRequest<Session>(`/sessions/${id}/extend`, { method: 'POST', body })
  },

  stopSession(id: string): Promise<Session> {
    return apiRequest<Session>(`/sessions/${id}/stop`, { method: 'POST' })
  },

  getTemplates(limit = 50, offset = 0): Promise<Page<Template>> {
    return apiRequest<Page<Template>>('/templates', { query: { limit, offset } })
  },

  createTemplate(body: TemplateInput): Promise<Template> {
    return apiRequest<Template>('/templates', { method: 'POST', body })
  },

  updateTemplate(id: string, body: TemplateInput): Promise<Template> {
    return apiRequest<Template>(`/templates/${id}`, { method: 'PUT', body })
  },

  deleteTemplate(id: string): Promise<Ack> {
    return apiRequest<Ack>(`/templates/${id}`, { method: 'DELETE' })
  },

  copyTemplate(id: string): Promise<Template> {
    return apiRequest<Template>(`/templates/${id}/copy`, { method: 'POST' })
  },

  setDefaultTemplate(id: string): Promise<Template> {
    return apiRequest<Template>(`/templates/${id}/default`, { method: 'POST' })
  },

  exportTemplate(id: string): Promise<TemplateInput> {
    return apiRequest<TemplateInput>(`/templates/${id}/export`)
  },

  importTemplate(body: TemplateInput): Promise<Template> {
    return apiRequest<Template>('/templates/import', { method: 'POST', body })
  },

  getTemplatePlan(id: string): Promise<DeploymentPlan> {
    return apiRequest<DeploymentPlan>(`/templates/${id}/plan`)
  },

  getDeployments(limit = 20, offset = 0): Promise<Page<Deployment>> {
    return apiRequest<Page<Deployment>>('/deployments', { query: { limit, offset } })
  },

  async getLastDeployment(): Promise<Deployment | null> {
    try {
      return await apiRequest<Deployment>('/deployments/last')
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        return null
      }
      throw err
    }
  },

  getDeploymentLogs(id: string, limit = 100): Promise<Page<Log>> {
    return apiRequest<Page<Log>>(`/deployments/${id}/logs`, { query: { limit } })
  },

  createDeployment(body: DeployRequest): Promise<Deployment> {
    return apiRequest<Deployment>('/deployments', { method: 'POST', body })
  },

  redeploy(id: string, body?: RedeployRequest): Promise<Deployment> {
    return apiRequest<Deployment>(`/deployments/${id}/redeploy`, { method: 'POST', body })
  },

  /**
   * Explicitly triggered ONLY by operator action. No request body; requires Idempotency-Key.
   */
  cancelDeployment(id: string, idempotencyKey?: string): Promise<Deployment> {
    return apiRequest<Deployment>(`/deployments/${id}/cancel`, {
      method: 'POST',
      idempotencyKey,
    })
  },

  getHistory(params: {
    limit?: number
    offset?: number
    from?: string
    to?: string
    gpu?: Gpu
    status?: TaskState
  }): Promise<Page<HistoryItem>> {
    return apiRequest<Page<HistoryItem>>('/history', { query: params })
  },

  getAnalytics(params: {
    group_by: AnalyticsGroupBy
    from?: string
    to?: string
    limit?: number
    offset?: number
    metric?: AnalyticsMetric
    timezone?: string
    gpu?: Gpu
  }): Promise<Page<Bucket>> {
    return apiRequest<Page<Bucket>>('/analytics', { query: params })
  },

  getTelegram(): Promise<Telegram> {
    return apiRequest<Telegram>('/telegram')
  },

  updateTelegram(body: ToggleRequest): Promise<Telegram> {
    return apiRequest<Telegram>('/telegram', { method: 'PUT', body })
  },

  /**
   * Explicitly triggered ONLY by operator click. Never auto-invoked on page load.
   * Sends no request body and attaches a fresh Idempotency-Key.
   */
  testTelegram(idempotencyKey?: string): Promise<Ack> {
    return apiRequest<Ack>('/telegram/test', {
      method: 'POST',
      idempotencyKey,
    })
  },

  getSettings(): Promise<Settings> {
    return apiRequest<Settings>('/settings')
  },

  updateSettings(body: Settings): Promise<Settings> {
    return apiRequest<Settings>('/settings', { method: 'PUT', body })
  },
}
