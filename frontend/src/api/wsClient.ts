import type { QueryClient } from '@tanstack/react-query'
import {
  invalidateAccountState,
  invalidateAutoScheduleState,
  invalidateDeploymentState,
  invalidateSessionState,
  invalidateSettingsState,
  invalidateTaskState,
  invalidateTemplateState,
} from '@/hooks/invalidation'
import { WS_EVENT_LABELS } from '@/lib/domainLabels'
import { getWsUrl } from '@/lib/env'
import { useAuthStore } from '@/stores/authStore'
import { useUiStore } from '@/stores/uiStore'
import type { Log, Page, WsEventFrame, WsHeartbeatFrame, WsReadyFrame } from '@/types/api'
import { queryKeys } from './endpoints'

export const MAX_BUFFERED_LOGS = 500
export const WS_HEARTBEAT_TIMEOUT_MS = 60_000

const seenLogIdsByPage = new WeakMap<Page<Log>, Set<string>>()

export function appendUniqueLog(
  prev: Page<Log> | undefined,
  log: Log,
  maxBufferedLogs = MAX_BUFFERED_LOGS,
): Page<Log> | undefined {
  if (!prev) return prev

  let seenIds = seenLogIdsByPage.get(prev)
  if (!seenIds) {
    seenIds = new Set(prev.items.map((item) => item.id))
    seenLogIdsByPage.set(prev, seenIds)
  }

  if (seenIds.has(log.id)) return prev

  const overflow = prev.items.length + 1 - maxBufferedLogs
  let nextItems: Log[]
  if (overflow > 0) {
    const evictCount = Math.min(overflow, prev.items.length)
    for (let i = 0; i < evictCount; i += 1) {
      seenIds.delete(prev.items[i].id)
    }
    nextItems = prev.items.slice(evictCount)
    nextItems.push(log)
  } else {
    nextItems = [...prev.items, log]
  }

  seenIds.add(log.id)
  const nextPage: Page<Log> = { items: nextItems, total: prev.total + 1 }
  seenLogIdsByPage.delete(prev)
  seenLogIdsByPage.set(nextPage, seenIds)
  return nextPage
}

/**
 * Conforms strictly to contracts/websocket.md (Event stream v0.9.0):
 * - First client frame: {"type":"authenticate","token":"<operator token>","after"?: number}
 * - Never sends token in URL or subprotocol; sends no client frames after authentication
 * - Ignores ready/heartbeat control frames in sequence tracking and resets liveness watchdog on every frame
 * - Tracks global sequence, ignores duplicates, resyncs on gap or resync_required
 * - Jittered backoff 1s..30s; does NOT auto-retry 4401 (auth failure) or 4403 (origin denial)
 */
class RealtimeClient {
  private ws: WebSocket | null = null
  private reconnectAttempt = 0
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private watchdogTimer: ReturnType<typeof setTimeout> | null = null
  private lastFrameAt: number | null = null
  private queryClient: QueryClient | null = null
  private active = false
  private lastSequence: number | null = null

  constructor() {
    useAuthStore.subscribe((state, prevState) => {
      if (state.authStatus === prevState.authStatus) return

      if (state.authStatus === 'session_expired') {
        this.pauseForReauth()
        return
      }

      if (state.authStatus === 'unauthenticated' || state.authStatus === 'backend_unreachable') {
        if (this.active || this.ws) {
          this.disconnect()
        }
        return
      }

      if (prevState.authStatus === 'session_expired' && state.authStatus === 'authenticated') {
        if (this.active) {
          this.reconnectNow()
        }
      }
    })
  }

  private isPausedForExpiredSession(): boolean {
    const { authStatus, authenticated, operatorToken } = useAuthStore.getState()
    return authStatus === 'session_expired' && !authenticated && !operatorToken
  }

  private pauseForReauth() {
    this.clearReconnectTimer()
    this.clearWatchdogTimer()
    this.lastFrameAt = null
    const prev = this.ws
    this.ws = null
    if (prev) {
      prev.close()
    }
    useUiStore.getState().setWsNextRetryAt(null)
  }

  connect(queryClient: QueryClient) {
    this.queryClient = queryClient
    if (this.active) return
    this.active = true
    this.openSocket()
  }

  reconnectNow() {
    if (!this.active) return
    if (this.isPausedForExpiredSession()) {
      this.pauseForReauth()
      return
    }
    this.clearReconnectTimer()
    this.clearWatchdogTimer()
    this.lastFrameAt = null
    this.reconnectAttempt = 0
    const prev = this.ws
    this.ws = null
    if (prev) {
      prev.close()
    }
    useUiStore.getState().setWsState('reconnecting', { nextRetryAt: null })
    this.openSocket()
  }

  checkLiveness() {
    if (!this.active || !this.ws || this.lastFrameAt === null) return
    const elapsed = Date.now() - this.lastFrameAt
    if (elapsed >= WS_HEARTBEAT_TIMEOUT_MS) {
      this.handleWatchdogTimeout(this.ws)
      return
    }
    this.armWatchdog(this.ws, WS_HEARTBEAT_TIMEOUT_MS - elapsed)
  }

  disconnect() {
    this.active = false
    this.lastSequence = null
    this.lastFrameAt = null
    this.clearReconnectTimer()
    this.clearWatchdogTimer()
    const prev = this.ws
    this.ws = null
    if (prev) {
      prev.close()
    }
    useUiStore.getState().setWsNextRetryAt(null)
  }

  private clearReconnectTimer() {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }

  private clearWatchdogTimer() {
    if (this.watchdogTimer !== null) {
      clearTimeout(this.watchdogTimer)
      this.watchdogTimer = null
    }
  }

  private resetWatchdog(ws: WebSocket) {
    if (!this.active || this.ws !== ws) return
    this.lastFrameAt = Date.now()
    this.armWatchdog(ws, WS_HEARTBEAT_TIMEOUT_MS)
  }

  private armWatchdog(ws: WebSocket, delayMs: number) {
    this.clearWatchdogTimer()
    this.watchdogTimer = setTimeout(() => {
      this.watchdogTimer = null
      if (!this.active || this.ws !== ws) return
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return
      }
      if (this.lastFrameAt !== null) {
        const elapsed = Date.now() - this.lastFrameAt
        if (elapsed < WS_HEARTBEAT_TIMEOUT_MS) {
          this.armWatchdog(ws, WS_HEARTBEAT_TIMEOUT_MS - elapsed)
          return
        }
      }
      this.handleWatchdogTimeout(ws)
    }, Math.max(0, delayMs))
  }

  private handleWatchdogTimeout(ws: WebSocket) {
    if (!this.active || this.ws !== ws) return
    this.clearWatchdogTimer()
    this.clearReconnectTimer()
    this.ws = null
    this.lastFrameAt = null
    try {
      ws.close()
    } catch {
      // ignore close errors on stale socket
    }
    useUiStore.getState().setWsState('reconnecting', {
      closeCode: null,
      closeReason: 'heartbeat_timeout',
      nextRetryAt: null,
    })
    this.reconnectAttempt = 0
    this.openSocket()
  }

  private openSocket() {
    if (!this.active) return
    if (this.isPausedForExpiredSession()) {
      this.pauseForReauth()
      return
    }
    const { operatorToken, authenticated } = useAuthStore.getState()
    if (!operatorToken && !authenticated) {
      this.clearReconnectTimer()
      this.clearWatchdogTimer()
      this.lastFrameAt = null
      useUiStore.getState().setWsState('disconnected', { nextRetryAt: null })
      return
    }

    try {
      const ws = new WebSocket(getWsUrl())
      this.ws = ws

      ws.onopen = () => {
        if (!this.active || this.ws !== ws) return
        const authFrame:
          | { type: 'authenticate'; token: string; after?: number }
          | { type: 'authenticate'; use_cookie: true; after?: number } = operatorToken
          ? { type: 'authenticate', token: operatorToken }
          : { type: 'authenticate', use_cookie: true }
        if (this.lastSequence !== null) {
          authFrame.after = this.lastSequence
        }
        ws.send(JSON.stringify(authFrame))
        this.resetWatchdog(ws)
      }

      ws.onmessage = (msg) => {
        if (!this.active || this.ws !== ws) return
        this.resetWatchdog(ws)
        try {
          const parsed = JSON.parse(String(msg.data)) as
            | WsReadyFrame
            | WsHeartbeatFrame
            | WsEventFrame
          if ('type' in parsed && parsed.type === 'heartbeat') {
            return
          }
          if ('type' in parsed && parsed.type === 'ready') {
            this.reconnectAttempt = 0
            this.clearReconnectTimer()
            useUiStore.getState().setWsState('connected')
            if (this.lastSequence === null) {
              this.lastSequence = parsed.latest
              return
            }
            if (this.lastSequence > parsed.latest) {
              this.lastSequence = parsed.latest
              void this.queryClient?.invalidateQueries()
            }
            return
          }
          this.handleEvent(parsed as WsEventFrame)
        } catch {
          // ignore malformed frames
        }
      }

      ws.onclose = (ev) => {
        if (this.ws !== ws) return
        this.ws = null
        this.clearWatchdogTimer()
        this.lastFrameAt = null
        if (!this.active) return
        if (ev.code === 4401) {
          this.clearReconnectTimer()
          useUiStore.getState().setWsState('auth_failed', {
            closeCode: 4401,
            closeReason: 'auth_expired',
            nextRetryAt: null,
          })
          useAuthStore
            .getState()
            .markSessionExpired('实时连接认证已失效 (4401)，请重新登录。')
          return
        }
        if (ev.code === 4403) {
          this.clearReconnectTimer()
          useUiStore.getState().setWsState('disconnected', {
            closeCode: 4403,
            closeReason: 'origin_rejected',
            nextRetryAt: null,
          })
          return
        }
        useUiStore.getState().setWsState('reconnecting', {
          closeCode: ev.code || null,
          closeReason: 'connection_lost',
          nextRetryAt: null,
        })
        this.scheduleReconnect()
      }

      ws.onerror = () => {
        if (this.ws !== ws) return
        ws.close()
      }
    } catch {
      this.ws = null
      this.clearWatchdogTimer()
      this.lastFrameAt = null
      useUiStore.getState().setWsState('disconnected', {
        closeCode: null,
        closeReason: 'connection_lost',
        nextRetryAt: null,
      })
      this.scheduleReconnect()
    }
  }

  private scheduleReconnect() {
    if (!this.active || this.isPausedForExpiredSession()) return
    this.clearReconnectTimer()
    const base = Math.min(30_000, 1000 * Math.pow(2, this.reconnectAttempt))
    const delayMs = Math.round(base * (0.8 + Math.random() * 0.4))
    this.reconnectAttempt += 1
    useUiStore.getState().setWsNextRetryAt(Date.now() + delayMs)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      useUiStore.getState().setWsNextRetryAt(null)
      this.openSocket()
    }, delayMs)
  }

  private handleEvent(event: WsEventFrame) {
    const qc = this.queryClient
    if (!qc) return

    if (this.lastSequence !== null) {
      if (event.sequence <= this.lastSequence) {
        return // ignore duplicate
      }
      if (event.sequence > this.lastSequence + 1) {
        this.lastSequence = event.sequence
        void qc.invalidateQueries()
        return
      }
    }
    this.lastSequence = event.sequence

    const { type, resource_id, log } = event

    if (type === 'resync_required') {
      void qc.invalidateQueries()
      return
    }

    if (type === 'log.created' && resource_id && log) {
      const appendUnique = (prev?: Page<Log>) => appendUniqueLog(prev, log)
      qc.setQueryData<Page<Log>>(queryKeys.taskLogs(resource_id), appendUnique)
      qc.setQueryData<Page<Log>>(queryKeys.sessionLogs(resource_id), appendUnique)
      qc.setQueryData<Page<Log>>(queryKeys.deploymentLogs(resource_id), appendUnique)
      return
    }

    if (type.startsWith('task.')) {
      void invalidateTaskState(qc)
      if (
        type === 'task.started' ||
        type === 'task.succeeded' ||
        type === 'task.failed' ||
        type === 'task.timed_out'
      ) {
        useUiStore.getState().pushNotification({
          id: `ws-${event.sequence}`,
          title:
            type === 'task.started'
              ? 'GPU 调度已开始'
              : type === 'task.succeeded'
                ? 'GPU 调度申请成功'
                : type === 'task.timed_out'
                  ? 'GPU 调度等待超时'
                  : 'GPU 调度失败',
          body: resource_id
            ? `任务 ${resource_id}：${WS_EVENT_LABELS[type]}`
            : WS_EVENT_LABELS[type],
          severity:
            type === 'task.failed'
              ? 'error'
              : type === 'task.timed_out'
                ? 'warn'
                : 'info',
          createdAt: event.at,
          read: false,
        })
      }
      return
    }

    if (type.startsWith('session.')) {
      void invalidateSessionState(qc, {
        includeDeployments: type === 'session.released',
      })
      if (
        type === 'session.stopping' ||
        type === 'session.disconnected' ||
        type === 'session.released'
      ) {
        useUiStore.getState().pushNotification({
          id: `ws-${event.sequence}`,
          title:
            type === 'session.stopping'
              ? '运行实例正在停止'
              : type === 'session.disconnected'
                ? '运行实例连接断开'
                : '运行实例已释放',
          body: resource_id
            ? `实例 ${resource_id}：${WS_EVENT_LABELS[type]}`
            : WS_EVENT_LABELS[type],
          severity: type === 'session.disconnected' ? 'warn' : 'info',
          createdAt: event.at,
          read: false,
        })
      }
      return
    }

    if (type.startsWith('deployment.')) {
      void invalidateDeploymentState(qc, {
        includeSessions: type === 'deployment.failed' || type === 'deployment.cancelled',
      })
      if (
        type === 'deployment.started' ||
        type === 'deployment.succeeded' ||
        type === 'deployment.failed' ||
        type === 'deployment.cancelled'
      ) {
        useUiStore.getState().pushNotification({
          id: `ws-${event.sequence}`,
          title:
            type === 'deployment.started'
              ? '应用部署已开始'
              : type === 'deployment.succeeded'
                ? '应用部署完成'
                : type === 'deployment.cancelled'
                  ? '应用部署已取消'
                  : '应用部署失败',
          body: resource_id
            ? `部署 ${resource_id}：${WS_EVENT_LABELS[type]}`
            : WS_EVENT_LABELS[type],
          severity:
            type === 'deployment.failed'
              ? 'error'
              : type === 'deployment.cancelled'
                ? 'warn'
                : 'info',
          createdAt: event.at,
          read: false,
        })
      }
      return
    }

    if (type.startsWith('account.')) {
      void invalidateAccountState(qc)
      if (type === 'account.low_balance' || type === 'account.auth_expired') {
        useUiStore.getState().pushNotification({
          id: `ws-${event.sequence}`,
          title: type === 'account.low_balance' ? '账号 CU 余额偏低' : 'Google 授权已过期',
          body:
            type === 'account.low_balance'
              ? `账号 ${resource_id ?? ''} 余额低于保护阈值`
              : `账号 ${resource_id ?? ''} 需要重新完成 Google OAuth 授权`,
          severity: type === 'account.auth_expired' ? 'error' : 'warn',
          createdAt: event.at,
          read: false,
        })
      }
      return
    }

    if (type === 'template.updated') {
      void invalidateTemplateState(qc)
      return
    }

    if (type === 'settings.updated') {
      void invalidateSettingsState(qc)
      return
    }

    if (type === 'auto_schedule.updated') {
      void invalidateAutoScheduleState(qc)
    }
  }
}

export const realtimeClient = new RealtimeClient()
