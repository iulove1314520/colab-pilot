import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { realtimeClient, WS_HEARTBEAT_TIMEOUT_MS } from '@/api/wsClient'
import { AppShell } from '@/components/layout/AppShell'
import { bindRealtimeAuthStore, createRealtimeAdapter } from '@/hooks/useRealtimeConnection'
import { useAuthStore } from '@/stores/authStore'
import { useUiStore } from '@/stores/uiStore'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

class MockWebSocket {
  static instances: MockWebSocket[] = []
  onopen: (() => void) | null = null
  onmessage: ((ev: { data: string }) => void) | null = null
  onclose: ((ev: { code: number }) => void) | null = null
  onerror: (() => void) | null = null
  sent: string[] = []
  closed = false

  constructor() {
    MockWebSocket.instances.push(this)
  }

  send(data: string) {
    this.sent.push(data)
  }

  close() {
    this.closed = true
  }
}

function setVisibilityState(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  })
}

describe('RealtimeClient heartbeats, watchdog, race guards, and 4403 handling', () => {
  const originalWs = globalThis.WebSocket
  let unsubAuth: (() => void) | null = null

  beforeEach(() => {
    MockWebSocket.instances = []
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket
    setVisibilityState('visible')
    useAuthStore.setState({
      operatorToken: 'test-token',
      authenticated: true,
      authMethod: 'bearer',
      lastAuthError: null,
    })
    useUiStore.setState({
      wsState: 'disconnected',
      wsCloseReason: null,
      wsNextRetryAt: null,
    })
    unsubAuth = bindRealtimeAuthStore(realtimeClient)
  })

  afterEach(() => {
    unsubAuth?.()
    unsubAuth = null
    realtimeClient.disconnect()
    globalThis.WebSocket = originalWs
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('ignores ready and heartbeat frames in sequence tracking and resets the liveness watchdog', () => {
    vi.useFakeTimers()
    const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries')

    realtimeClient.connect(createRealtimeAdapter(qc))
    const ws = MockWebSocket.instances[0]
    ws.onopen?.()
    ws.onmessage?.({ data: JSON.stringify({ type: 'ready', latest: 10 }) })

    expect(useUiStore.getState().wsState).toBe('connected')

    // Advance 40s and deliver a heartbeat — should reset watchdog and NOT reconnect
    vi.advanceTimersByTime(40_000)
    ws.onmessage?.({ data: JSON.stringify({ type: 'heartbeat' }) })
    vi.advanceTimersByTime(40_000)
    expect(MockWebSocket.instances).toHaveLength(1)
    expect(ws.closed).toBe(false)
    expect(useUiStore.getState().wsState).toBe('connected')

    // Next real event with sequence 11 should be accepted without gap invalidation
    ws.onmessage?.({
      data: JSON.stringify({
        sequence: 11,
        type: 'settings.updated',
        resource_id: null,
        at: '2026-01-01T00:00:00Z',
        log: null,
      }),
    })
    expect(invalidateSpy).not.toHaveBeenCalledWith()
  })

  it('transitions to reconnecting and opens a fresh socket when heartbeat watchdog expires', () => {
    vi.useFakeTimers()
    const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })

    realtimeClient.connect(createRealtimeAdapter(qc))
    const ws1 = MockWebSocket.instances[0]
    ws1.onopen?.()
    ws1.onmessage?.({ data: JSON.stringify({ type: 'ready', latest: 5 }) })
    expect(useUiStore.getState().wsState).toBe('connected')

    vi.advanceTimersByTime(WS_HEARTBEAT_TIMEOUT_MS)

    expect(ws1.closed).toBe(true)
    expect(useUiStore.getState().wsState).toBe('reconnecting')
    expect(useUiStore.getState().wsCloseReason).toBe('heartbeat_timeout')
    expect(MockWebSocket.instances).toHaveLength(2)
  })

  it('does not trigger false reconnect loops while tab is hidden and checks elapsed wall-clock time on visibility', () => {
    vi.useFakeTimers()
    const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })

    realtimeClient.connect(createRealtimeAdapter(qc))
    const ws1 = MockWebSocket.instances[0]
    ws1.onopen?.()
    ws1.onmessage?.({ data: JSON.stringify({ type: 'ready', latest: 7 }) })

    // Hide tab and advance past heartbeat timeout — no background reconnect loop
    setVisibilityState('hidden')
    vi.advanceTimersByTime(WS_HEARTBEAT_TIMEOUT_MS + 5_000)
    expect(MockWebSocket.instances).toHaveLength(1)
    expect(ws1.closed).toBe(false)

    // When tab becomes visible again, checkLiveness sees elapsed wall-clock time and reconnects
    setVisibilityState('visible')
    realtimeClient.checkLiveness()
    expect(ws1.closed).toBe(true)
    expect(useUiStore.getState().wsState).toBe('reconnecting')
    expect(MockWebSocket.instances).toHaveLength(2)
  })

  it('ignores delayed onclose/onerror/onmessage from a replaced socket so this.ws is never nulled or double-scheduled', () => {
    vi.useFakeTimers()
    const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })

    realtimeClient.connect(createRealtimeAdapter(qc))
    const ws1 = MockWebSocket.instances[0]
    ws1.onopen?.()
    ws1.onmessage?.({ data: JSON.stringify({ type: 'ready', latest: 1 }) })

    // Replace socket via reconnectNow()
    realtimeClient.reconnectNow()
    const ws2 = MockWebSocket.instances[1]
    ws2.onopen?.()
    ws2.onmessage?.({ data: JSON.stringify({ type: 'ready', latest: 1 }) })
    expect(useUiStore.getState().wsState).toBe('connected')

    // Delayed events from old ws1 must be completely ignored
    ws1.onerror?.()
    ws1.onclose?.({ code: 1006 })
    ws1.onmessage?.({
      data: JSON.stringify({
        sequence: 99,
        type: 'resync_required',
        resource_id: null,
        at: '2026-01-01T00:00:00Z',
        log: null,
      }),
    })

    expect(useUiStore.getState().wsState).toBe('connected')
    expect(useUiStore.getState().wsNextRetryAt).toBeNull()
    expect(ws2.closed).toBe(false)

    // Advancing timers should NOT open a duplicate socket from ws1's onclose
    vi.advanceTimersByTime(5_000)
    expect(MockWebSocket.instances).toHaveLength(2)
  })

  it('clears any prior reconnectTimer in scheduleReconnect() and publishes wsNextRetryAt to uiStore', () => {
    vi.useFakeTimers()
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout')
    const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })

    realtimeClient.connect(createRealtimeAdapter(qc))
    const clientInternals = realtimeClient as unknown as {
      scheduleReconnect: () => void
    }

    clientInternals.scheduleReconnect()
    const firstRetryAt = useUiStore.getState().wsNextRetryAt
    expect(firstRetryAt).toBeTypeOf('number')
    expect(firstRetryAt!).toBeGreaterThan(Date.now())

    const callsBefore = clearTimeoutSpy.mock.calls.length
    clientInternals.scheduleReconnect()
    expect(clearTimeoutSpy.mock.calls.length).toBeGreaterThan(callsBefore)

    const secondRetryAt = useUiStore.getState().wsNextRetryAt
    expect(secondRetryAt).toBeTypeOf('number')

    // Only one timer should fire and open one new socket
    vi.advanceTimersByTime(60_000)
    expect(MockWebSocket.instances).toHaveLength(2)
    expect(useUiStore.getState().wsNextRetryAt).toBeNull()
  })

  it('distinguishes close code 4403 (origin rejected) from 4401 (auth expired)', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })

    realtimeClient.connect(createRealtimeAdapter(qc))
    const ws1 = MockWebSocket.instances[0]
    ws1.onclose?.({ code: 4403 })

    expect(useUiStore.getState().wsState).toBe('disconnected')
    expect(useUiStore.getState().wsCloseReason).toBe('origin_rejected')
    expect(useUiStore.getState().wsNextRetryAt).toBeNull()
    // 4403 must NOT wipe operatorToken
    expect(useAuthStore.getState().operatorToken).toBe('test-token')

    // Now test 4401
    realtimeClient.reconnectNow()
    const ws2 = MockWebSocket.instances[1]
    ws2.onclose?.({ code: 4401 })

    expect(useUiStore.getState().wsState).toBe('auth_failed')
    expect(useUiStore.getState().wsCloseReason).toBe('auth_expired')
    expect(useAuthStore.getState().operatorToken).toBe('')
  })

  it('tears down timers and sockets consistently across pauseForReauth, reconnectNow, and disconnect', () => {
    vi.useFakeTimers()
    useAuthStore.setState({
      authStatus: 'authenticated',
      authenticated: true,
      operatorToken: 'test-token',
    })
    const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })

    realtimeClient.connect(createRealtimeAdapter(qc))
    const ws1 = MockWebSocket.instances[0]
    ws1.onopen?.()
    ws1.onmessage?.({ data: JSON.stringify({ type: 'ready', latest: 1 }) })
    useUiStore.getState().setWsNextRetryAt(Date.now() + 5_000)

    // session_expired triggers pauseForReauth: closes socket, clears nextRetryAt, keeps wsState untouched
    useAuthStore.setState({
      authStatus: 'session_expired',
      authenticated: false,
      operatorToken: '',
    })
    expect(ws1.closed).toBe(true)
    expect(useUiStore.getState().wsNextRetryAt).toBeNull()
    expect(useUiStore.getState().wsState).toBe('connected')

    // Re-authenticating triggers reconnectNow: sets wsState to reconnecting with nextRetryAt null and opens ws2
    useAuthStore.setState({
      authStatus: 'authenticated',
      authenticated: true,
      operatorToken: 'test-token',
    })
    expect(MockWebSocket.instances).toHaveLength(2)
    expect(useUiStore.getState().wsState).toBe('reconnecting')
    expect(useUiStore.getState().wsNextRetryAt).toBeNull()

    const ws2 = MockWebSocket.instances[1]
    useUiStore.getState().setWsNextRetryAt(Date.now() + 8_000)

    // disconnect closes socket and clears nextRetryAt without changing wsState
    realtimeClient.disconnect()
    expect(ws2.closed).toBe(true)
    expect(useUiStore.getState().wsNextRetryAt).toBeNull()
    expect(useUiStore.getState().wsState).toBe('reconnecting')
  })
})

describe('AppShell & TopHeader reconnect controls and 4403 UI guidance', () => {
  let fetchHandle: ApiFetchMockHandle

  function renderShell() {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/" element={<div>Dashboard Content</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
  }

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
    setVisibilityState('visible')
    useAuthStore.setState({
      operatorToken: 'test-token',
      authenticated: true,
      authMethod: 'bearer',
      lastAuthError: null,
    })
    useUiStore.setState({
      wsState: 'disconnected',
      wsCloseReason: null,
      wsNextRetryAt: null,
    })
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('invokes realtimeClient.reconnectNow() on window online and document visibilitychange when not connected and cleans up on unmount', () => {
    const connectSpy = vi.spyOn(realtimeClient, 'connect').mockImplementation(() => {})
    const disconnectSpy = vi.spyOn(realtimeClient, 'disconnect').mockImplementation(() => {})
    const reconnectSpy = vi.spyOn(realtimeClient, 'reconnectNow').mockImplementation(() => {})

    const { unmount } = renderShell()
    expect(connectSpy).toHaveBeenCalledTimes(1)

    useUiStore.setState({ wsState: 'reconnecting' })
    window.dispatchEvent(new Event('online'))
    expect(reconnectSpy).toHaveBeenCalledTimes(1)

    setVisibilityState('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(reconnectSpy).toHaveBeenCalledTimes(2)

    // When already connected, online should NOT trigger reconnectNow
    useUiStore.setState({ wsState: 'connected' })
    window.dispatchEvent(new Event('online'))
    expect(reconnectSpy).toHaveBeenCalledTimes(2)

    // Unmount must remove listeners
    unmount()
    expect(disconnectSpy).toHaveBeenCalledTimes(1)
    useUiStore.setState({ wsState: 'disconnected' })
    window.dispatchEvent(new Event('online'))
    document.dispatchEvent(new Event('visibilitychange'))
    expect(reconnectSpy).toHaveBeenCalledTimes(2)
  })

  it('renders interactive header status button and stale-data banner button that trigger reconnectNow()', async () => {
    const user = userEvent.setup()
    vi.spyOn(realtimeClient, 'connect').mockImplementation(() => {})
    vi.spyOn(realtimeClient, 'disconnect').mockImplementation(() => {})
    const reconnectSpy = vi.spyOn(realtimeClient, 'reconnectNow').mockImplementation(() => {})

    useUiStore.setState({
      wsState: 'reconnecting',
      wsCloseReason: 'connection_lost',
      wsNextRetryAt: Date.now() + 12_000,
    })

    renderShell()

    expect(screen.getByText('实时连接已中断，正在自动重连')).toBeInTheDocument()
    expect(screen.getByText(/秒后自动重试/)).toBeInTheDocument()

    const headerBtn = screen.getByRole('button', { name: /重连中，点击立即重连/ })
    await user.click(headerBtn)
    expect(reconnectSpy).toHaveBeenCalledTimes(1)

    const bannerBtn = screen.getByRole('button', { name: '立即重连' })
    await user.click(bannerBtn)
    expect(reconnectSpy).toHaveBeenCalledTimes(2)

    // When connected, banner disappears and header button is no longer rendered
    act(() => {
      useUiStore.getState().setWsState('connected')
    })
    expect(screen.queryByText('实时连接已中断，正在自动重连')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /点击立即重连/ })).not.toBeInTheDocument()
  })

  it('displays targeted origin-rejection guidance and retry recovery action for close code 4403 instead of unexplained auth_failed', async () => {
    const user = userEvent.setup()
    vi.spyOn(realtimeClient, 'connect').mockImplementation(() => {})
    vi.spyOn(realtimeClient, 'disconnect').mockImplementation(() => {})
    const reconnectSpy = vi.spyOn(realtimeClient, 'reconnectNow').mockImplementation(() => {})

    useUiStore.setState({
      wsState: 'disconnected',
      wsCloseReason: 'origin_rejected',
      wsNextRetryAt: null,
    })

    renderShell()

    expect(screen.getByRole('button', { name: /来源被拒，点击立即重连/ })).toBeInTheDocument()
    expect(screen.getByText('实时连接被拒绝（来源校验未通过，4403）')).toBeInTheDocument()
    expect(screen.getByText(/服务端拒绝了当前页面访问来源/)).toBeInTheDocument()
    expect(screen.queryByText('认证失败')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '立即重试' }))
    expect(reconnectSpy).toHaveBeenCalledTimes(1)
  })
})
