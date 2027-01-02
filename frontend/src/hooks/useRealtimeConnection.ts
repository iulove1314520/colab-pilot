import * as React from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { queryKeys } from '@/api/endpoints'
import {
  appendUniqueLog,
  realtimeClient,
  type RealtimeClient,
  type RealtimeClientAdapter,
} from '@/api/wsClient'
import { WS_EVENT_LABELS } from '@/lib/domainLabels'
import { useAuthStore } from '@/stores/authStore'
import { useUiStore } from '@/stores/uiStore'
import type { AppNotification, EventType, Log, Page, WsEventFrame } from '@/types/api'
import {
  invalidateAccountState,
  invalidateAutoScheduleState,
  invalidateDeploymentState,
  invalidateSessionState,
  invalidateSettingsState,
  invalidateTaskState,
  invalidateTemplateState,
} from './invalidation'

type EventNotificationDescriptor = {
  title: string
  severity: AppNotification['severity']
  resourcePrefix?: string
  formatBody?: (resourceId: WsEventFrame['resource_id']) => string
}

const WS_EVENT_NOTIFICATIONS: Partial<Record<EventType, EventNotificationDescriptor>> = {
  'task.started': { title: 'GPU 调度已开始', severity: 'info', resourcePrefix: '任务' },
  'task.succeeded': { title: 'GPU 调度申请成功', severity: 'info', resourcePrefix: '任务' },
  'task.timed_out': { title: 'GPU 调度等待超时', severity: 'warn', resourcePrefix: '任务' },
  'task.failed': { title: 'GPU 调度失败', severity: 'error', resourcePrefix: '任务' },
  'session.stopping': { title: '运行实例正在停止', severity: 'info', resourcePrefix: '实例' },
  'session.disconnected': { title: '运行实例连接断开', severity: 'warn', resourcePrefix: '实例' },
  'session.released': { title: '运行实例已释放', severity: 'info', resourcePrefix: '实例' },
  'deployment.started': { title: '应用部署已开始', severity: 'info', resourcePrefix: '部署' },
  'deployment.succeeded': { title: '应用部署完成', severity: 'info', resourcePrefix: '部署' },
  'deployment.cancelled': { title: '应用部署已取消', severity: 'warn', resourcePrefix: '部署' },
  'deployment.failed': { title: '应用部署失败', severity: 'error', resourcePrefix: '部署' },
  'account.low_balance': {
    title: '账号 CU 余额偏低',
    severity: 'warn',
    formatBody: (id) => `账号 ${id ?? ''} 余额低于保护阈值`,
  },
  'account.auth_expired': {
    title: 'Google 授权已过期',
    severity: 'error',
    formatBody: (id) => `账号 ${id ?? ''} 需要重新完成 Google OAuth 授权`,
  },
}

function pushEventNotification(event: WsEventFrame): void {
  const descriptor = WS_EVENT_NOTIFICATIONS[event.type]
  if (!descriptor) return
  const body = descriptor.formatBody
    ? descriptor.formatBody(event.resource_id)
    : event.resource_id
      ? `${descriptor.resourcePrefix} ${event.resource_id}：${WS_EVENT_LABELS[event.type]}`
      : WS_EVENT_LABELS[event.type]
  useUiStore.getState().pushNotification({
    id: `ws-${event.sequence}`,
    title: descriptor.title,
    body,
    severity: descriptor.severity,
    createdAt: event.at,
    read: false,
  })
}

export function handleRealtimeEvent(queryClient: QueryClient, event: WsEventFrame): void {
  const { type, resource_id, log } = event

  if (type === 'log.created' && resource_id && log) {
    const appendUnique = (prev?: Page<Log>) => appendUniqueLog(prev, log)
    queryClient.setQueryData<Page<Log>>(queryKeys.taskLogs(resource_id), appendUnique)
    queryClient.setQueryData<Page<Log>>(queryKeys.sessionLogs(resource_id), appendUnique)
    queryClient.setQueryData<Page<Log>>(queryKeys.deploymentLogs(resource_id), appendUnique)
    return
  }

  if (type.startsWith('task.')) {
    void invalidateTaskState(queryClient)
    pushEventNotification(event)
    return
  }

  if (type.startsWith('session.')) {
    void invalidateSessionState(queryClient, {
      includeDeployments: type === 'session.released',
    })
    pushEventNotification(event)
    return
  }

  if (type.startsWith('deployment.')) {
    void invalidateDeploymentState(queryClient, {
      includeList: type !== 'deployment.updated',
      includeSessions: type === 'deployment.failed' || type === 'deployment.cancelled',
    })
    pushEventNotification(event)
    return
  }

  if (type.startsWith('account.')) {
    void invalidateAccountState(queryClient)
    pushEventNotification(event)
    return
  }

  if (type === 'template.updated') {
    void invalidateTemplateState(queryClient)
    return
  }

  if (type === 'settings.updated') {
    void invalidateSettingsState(queryClient)
    return
  }

  if (type === 'auto_schedule.updated') {
    void invalidateAutoScheduleState(queryClient)
  }
}

function isSessionExpired(): boolean {
  const { authStatus, authenticated, operatorToken } = useAuthStore.getState()
  return authStatus === 'session_expired' && !authenticated && !operatorToken
}

export function createRealtimeAdapter(queryClient: QueryClient): RealtimeClientAdapter {
  return {
    getAuthState: () => {
      const { operatorToken, authenticated, authStatus } = useAuthStore.getState()
      return {
        operatorToken,
        authenticated,
        isSessionExpired: authStatus === 'session_expired' && !authenticated && !operatorToken,
      }
    },
    onStateChange: (state, meta) => {
      useUiStore.getState().setWsState(state, meta)
    },
    onNextRetryAtChange: (nextRetryAt) => {
      useUiStore.getState().setWsNextRetryAt(nextRetryAt)
    },
    onAuthExpired: (reason) => {
      useAuthStore.getState().markSessionExpired(reason)
    },
    onEvent: (event) => {
      handleRealtimeEvent(queryClient, event)
    },
    onResync: () => {
      void queryClient.invalidateQueries()
    },
  }
}

export function bindRealtimeAuthStore(client: RealtimeClient = realtimeClient): () => void {
  return useAuthStore.subscribe((state, prevState) => {
    if (state.authStatus === prevState.authStatus) return

    if (state.authStatus === 'session_expired') {
      client.pauseForReauth()
      return
    }

    if (state.authStatus === 'unauthenticated' || state.authStatus === 'backend_unreachable') {
      if (client.hasActiveConnection()) {
        client.disconnect()
      }
      return
    }

    if (prevState.authStatus === 'session_expired' && state.authStatus === 'authenticated') {
      client.reconnectNow()
    }
  })
}

const reconnectRealtime = () => realtimeClient.reconnectNow()
const disconnectRealtime = () => realtimeClient.disconnect()

export function useRealtimeControls() {
  return {
    reconnect: reconnectRealtime,
    disconnect: disconnectRealtime,
  }
}

export function useRealtimeConnection() {
  const queryClient = useQueryClient()

  React.useEffect(() => {
    const unsubAuth = bindRealtimeAuthStore(realtimeClient)
    realtimeClient.connect(createRealtimeAdapter(queryClient))

    const handleOnline = () => {
      if (isSessionExpired()) return
      if (useUiStore.getState().wsState !== 'connected') {
        realtimeClient.reconnectNow()
      }
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return
      if (isSessionExpired()) return
      if (useUiStore.getState().wsState !== 'connected') {
        realtimeClient.reconnectNow()
      } else {
        realtimeClient.checkLiveness()
      }
    }

    window.addEventListener('online', handleOnline)
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      window.removeEventListener('online', handleOnline)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      unsubAuth()
      realtimeClient.disconnect()
    }
  }, [queryClient])

  return useRealtimeControls()
}
