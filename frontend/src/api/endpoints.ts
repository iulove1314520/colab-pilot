import { authApi } from './authApi'
import { deployApi } from './deployApi'
import { schedulerApi } from './schedulerApi'
import { systemApi } from './systemApi'
import type { AnalyticsGroupBy, AnalyticsMetric, Gpu, Kind } from '@/types/api'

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
  ...authApi,
  ...schedulerApi,
  ...deployApi,
  ...systemApi,
}
