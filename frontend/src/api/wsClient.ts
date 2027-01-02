import { getWsUrl } from '@/lib/env'
import type {
  ConnectionState,
  Log,
  Page,
  WsAuthenticateFrame,
  WsCloseReason,
  WsEventFrame,
  WsHeartbeatFrame,
  WsReadyFrame,
} from '@/types/api'

export const MAX_BUFFERED_LOGS = 500
export const WS_HEARTBEAT_TIMEOUT_MS = 60_000
export const WS_RECONNECT_MIN_MS = 1_000
export const WS_RECONNECT_MAX_MS = 30_000
export const WS_CLOSE_CODES = {
  malformed_input: 4400,
  authentication_failed: 4401,
  origin_denied: 4403,
} as const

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

export interface RealtimeAuthState {
  operatorToken: string
  authenticated: boolean
  isSessionExpired: boolean
}

export interface RealtimeWsStateMeta {
  closeReason?: WsCloseReason | null
  nextRetryAt?: number | null
}

export interface RealtimeClientAdapter {
  getAuthState: () => RealtimeAuthState
  onStateChange: (state: ConnectionState, meta?: RealtimeWsStateMeta) => void
  onNextRetryAtChange: (nextRetryAt: number | null) => void
  onAuthExpired: (reason: string) => void
  onEvent: (event: WsEventFrame) => void
  onResync: () => void
}

/**
 * Conforms strictly to contracts/websocket.md (Event stream v0.9.0):
 * - First client frame: {"type":"authenticate","token":"<operator token>","after"?: number}
 * - Never sends token in URL or subprotocol; sends no client frames after authentication
 * - Ignores ready/heartbeat control frames in sequence tracking and resets liveness watchdog on every frame
 * - Tracks global sequence, ignores duplicates, resyncs on gap or resync_required
 * - Jittered backoff 1s..30s; does NOT auto-retry 4401 (auth failure) or 4403 (origin denial)
 */
export class RealtimeClient {
  private ws: WebSocket | null = null
  private reconnectAttempt = 0
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private watchdogTimer: ReturnType<typeof setTimeout> | null = null
  private lastFrameAt: number | null = null
  private adapter: RealtimeClientAdapter | null = null
  private active = false
  private lastSequence: number | null = null

  hasActiveConnection(): boolean {
    return this.active || this.ws !== null
  }

  private isPausedForExpiredSession(): boolean {
    return this.adapter?.getAuthState().isSessionExpired ?? false
  }

  private teardownSocket() {
    this.clearReconnectTimer()
    this.clearWatchdogTimer()
    this.lastFrameAt = null
    const prev = this.ws
    this.ws = null
    if (prev) {
      prev.close()
    }
  }

  pauseForReauth() {
    this.teardownSocket()
    this.adapter?.onNextRetryAtChange(null)
  }

  connect(adapter: RealtimeClientAdapter) {
    this.adapter = adapter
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
    this.reconnectAttempt = 0
    this.teardownSocket()
    this.adapter?.onStateChange('reconnecting', { nextRetryAt: null })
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
    this.teardownSocket()
    this.adapter?.onNextRetryAtChange(null)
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
    this.adapter?.onStateChange('reconnecting', {
      closeReason: 'heartbeat_timeout',
      nextRetryAt: null,
    })
    this.reconnectAttempt = 0
    this.openSocket()
  }

  private openSocket() {
    if (!this.active || !this.adapter) return
    if (this.isPausedForExpiredSession()) {
      this.pauseForReauth()
      return
    }
    const { operatorToken, authenticated } = this.adapter.getAuthState()
    if (!operatorToken && !authenticated) {
      this.clearReconnectTimer()
      this.clearWatchdogTimer()
      this.lastFrameAt = null
      this.adapter.onStateChange('disconnected', { nextRetryAt: null })
      return
    }

    try {
      const ws = new WebSocket(getWsUrl())
      this.ws = ws

      ws.onopen = () => {
        if (!this.active || this.ws !== ws) return
        const authFrame: WsAuthenticateFrame = operatorToken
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
            this.adapter?.onStateChange('connected')
            if (this.lastSequence === null) {
              this.lastSequence = parsed.latest
              return
            }
            if (this.lastSequence > parsed.latest) {
              this.lastSequence = parsed.latest
              this.adapter?.onResync()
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
        if (ev.code === WS_CLOSE_CODES.authentication_failed) {
          this.clearReconnectTimer()
          this.adapter?.onStateChange('auth_failed', {
            closeReason: 'auth_expired',
            nextRetryAt: null,
          })
          this.adapter?.onAuthExpired(
            `实时连接认证已失效 (${WS_CLOSE_CODES.authentication_failed})，请重新登录。`,
          )
          return
        }
        if (ev.code === WS_CLOSE_CODES.origin_denied) {
          this.clearReconnectTimer()
          this.adapter?.onStateChange('disconnected', {
            closeReason: 'origin_rejected',
            nextRetryAt: null,
          })
          return
        }
        this.adapter?.onStateChange('reconnecting', {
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
      this.adapter?.onStateChange('disconnected', {
        closeReason: 'connection_lost',
        nextRetryAt: null,
      })
      this.scheduleReconnect()
    }
  }

  private scheduleReconnect() {
    if (!this.active || this.isPausedForExpiredSession()) return
    this.clearReconnectTimer()
    const base = Math.min(
      WS_RECONNECT_MAX_MS,
      WS_RECONNECT_MIN_MS * Math.pow(2, this.reconnectAttempt),
    )
    const delayMs = Math.round(base * (0.8 + Math.random() * 0.4))
    this.reconnectAttempt += 1
    this.adapter?.onNextRetryAtChange(Date.now() + delayMs)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.adapter?.onNextRetryAtChange(null)
      this.openSocket()
    }, delayMs)
  }

  private handleEvent(event: WsEventFrame) {
    if (!this.adapter) return

    if (this.lastSequence !== null) {
      if (event.sequence <= this.lastSequence) {
        return // ignore duplicate
      }
      if (event.sequence > this.lastSequence + 1) {
        this.lastSequence = event.sequence
        this.adapter.onResync()
        return
      }
    }
    this.lastSequence = event.sequence

    if (event.type === 'resync_required') {
      this.adapter.onResync()
      return
    }

    this.adapter.onEvent(event)
  }
}

export const realtimeClient = new RealtimeClient()
