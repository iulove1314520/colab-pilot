import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, apiRequest } from '@/api/client'
import { api } from '@/api/endpoints'
import { realtimeClient } from '@/api/wsClient'
import { AppRoutes } from '@/App'
import { AuthGate, LoginScreen } from '@/components/auth/LoginGate'
import * as webauthn from '@/lib/webauthn'
import { AccountPage } from '@/pages/AccountPage'
import { SettingsPage } from '@/pages/SettingsPage'
import { useAuthStore } from '@/stores/authStore'
import { useUiStore } from '@/stores/uiStore'
import type { Account, Page } from '@/types/api'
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

function resetAuthStore(overrides: Partial<ReturnType<typeof useAuthStore.getState>> = {}) {
  useAuthStore.setState({
    authStatus: 'authenticated',
    outageError: null,
    operatorToken: '',
    lastAuthError: null,
    authenticated: true,
    authMethod: 'cookie',
    passkeyRegistered: true,
    passkeySupported: true,
    rpId: 'colab.example.com',
    ...overrides,
  })
}

describe('Auth state machine, startup outage retry, and non-destructive re-auth modal', () => {
  let fetchHandle: ApiFetchMockHandle | null = null
  const originalWs = globalThis.WebSocket

  beforeEach(() => {
    MockWebSocket.instances = []
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket
    useUiStore.setState({
      wsState: 'disconnected',
      wsCloseCode: null,
      wsCloseReason: null,
      wsNextRetryAt: null,
    })
  })

  afterEach(() => {
    realtimeClient.disconnect()
    fetchHandle?.restore()
    fetchHandle = null
    globalThis.WebSocket = originalWs
    vi.restoreAllMocks()
  })

  it('renders backend-unreachable retry screen on network error or HTTP 502/503 and recovers on retry', async () => {
    const user = userEvent.setup()
    fetchHandle = installApiFetchMock()
    resetAuthStore({
      authStatus: 'checking',
      authenticated: false,
      authMethod: 'none',
    })

    const sessionSpy = vi
      .spyOn(api, 'getAuthSession')
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new ApiError('请求失败 (503)', 503, 'internal_error'))
      .mockResolvedValueOnce({
        authenticated: true,
        method: 'cookie',
        passkey_registered: true,
        passkey_supported: true,
        rp_id: 'colab.example.com',
      })

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/']}>
          <AuthGate enforceGate>
            <AppRoutes />
          </AuthGate>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Network error -> backend_unreachable screen instead of LoginScreen
    expect(await screen.findByText('无法连接到后端服务')).toBeInTheDocument()
    expect(screen.getByText('Failed to fetch')).toBeInTheDocument()
    expect(screen.queryByLabelText('Operator Token')).not.toBeInTheDocument()
    expect(useAuthStore.getState().authStatus).toBe('backend_unreachable')

    // Retry hits HTTP 503 -> still shows backend_unreachable with 503 summary
    await user.click(screen.getByRole('button', { name: /重试连接/ }))
    expect(await screen.findByText('请求失败 (503)')).toBeInTheDocument()
    expect(screen.queryByLabelText('Operator Token')).not.toBeInTheDocument()

    // Second retry recovers -> opens dashboard
    await user.click(screen.getByRole('button', { name: /重试连接/ }))
    expect(await screen.findByText('剩余 CU')).toBeInTheDocument()
    expect(useAuthStore.getState().authStatus).toBe('authenticated')
    expect(sessionSpy).toHaveBeenCalledTimes(3)
  })

  it('preserves unsaved SettingsPage edits on mid-session HTTP 401 and reconnects WS + invalidates queries after re-auth', async () => {
    const user = userEvent.setup()
    fetchHandle = installApiFetchMock({ dashboardSession: null })
    resetAuthStore()

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
    const loginSpy = vi.spyOn(api, 'loginWithToken').mockResolvedValue({
      authenticated: true,
      method: 'cookie',
      passkey_registered: true,
      passkey_supported: true,
      rp_id: 'colab.example.com',
    })

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/settings']}>
          <AuthGate enforceGate>
            <AppRoutes />
          </AuthGate>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Wait for SettingsPage to load and edit run_minutes
    const runMinsInput = await screen.findByLabelText('默认运行时长（分钟）')
    await user.clear(runMinsInput)
    await user.type(runMinsInput, '240')
    expect(runMinsInput).toHaveValue(240)

    const wsCountBefore401 = MockWebSocket.instances.length
    expect(wsCountBefore401).toBeGreaterThanOrEqual(1)

    // Trigger parallel HTTP 401 responses via apiRequest and verify idempotent single transition
    let statusTransitions = 0
    const unsub = useAuthStore.subscribe((state, prev) => {
      if (state.authStatus !== prev.authStatus) {
        statusTransitions += 1
      }
    })

    const make401Response = () =>
      Promise.resolve(
        new Response(JSON.stringify({ code: 'unauthorized', message: 'expired' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
    fetchHandle.fetchMock
      .mockImplementationOnce(make401Response)
      .mockImplementationOnce(make401Response)
      .mockImplementationOnce(make401Response)

    await act(async () => {
      await Promise.allSettled([
        apiRequest('/parallel-401-a'),
        apiRequest('/parallel-401-b'),
        apiRequest('/parallel-401-c'),
      ])
    })
    unsub()

    expect(statusTransitions).toBe(1)
    expect(useAuthStore.getState().authStatus).toBe('session_expired')

    // Blocking re-auth modal appears over still-mounted SettingsPage
    expect(await screen.findByText('会话已过期，请重新登录')).toBeInTheDocument()
    expect(screen.getByLabelText('默认运行时长（分钟）')).toHaveValue(240)

    // WS reconnects are paused while session_expired
    const wsCountDuringExpired = MockWebSocket.instances.length
    realtimeClient.reconnectNow()
    window.dispatchEvent(new Event('online'))
    expect(MockWebSocket.instances).toHaveLength(wsCountDuringExpired)

    // Re-authenticate inside the modal
    await user.type(screen.getByLabelText('Operator Token'), 'fresh-operator-token')
    await user.click(screen.getByRole('button', { name: /重新验证并继续/ }))

    await waitFor(() => {
      expect(loginSpy).toHaveBeenCalledWith('fresh-operator-token')
      expect(useAuthStore.getState().authStatus).toBe('authenticated')
      expect(screen.queryByText('会话已过期，请重新登录')).not.toBeInTheDocument()
    })

    // Unsaved edit is preserved, active queries invalidated, and WS reconnected
    expect(screen.getByLabelText('默认运行时长（分钟）')).toHaveValue(240)
    expect(invalidateSpy).toHaveBeenCalled()
    expect(MockWebSocket.instances.length).toBeGreaterThan(wsCountDuringExpired)
    // Bearer token is never persisted to web storage
    expect(localStorage.getItem('operatorToken')).toBeNull()
    expect(sessionStorage.getItem('operatorToken')).toBeNull()
  })

  it('transitions to session_expired on WebSocket 4401 and supports Sign out and clear data', async () => {
    const user = userEvent.setup()
    fetchHandle = installApiFetchMock()
    resetAuthStore()

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const clearSpy = vi.spyOn(queryClient, 'clear')
    const disconnectSpy = vi.spyOn(realtimeClient, 'disconnect')

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/settings']}>
          <AuthGate enforceGate>
            <AppRoutes />
          </AuthGate>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByLabelText('默认运行时长（分钟）')).toBeInTheDocument()
    const ws = MockWebSocket.instances[0]
    expect(ws).toBeDefined()

    // Trigger WebSocket 4401 close
    act(() => {
      ws.onclose?.({ code: 4401 })
    })

    expect(useAuthStore.getState().authStatus).toBe('session_expired')
    expect(await screen.findByText('会话已过期，请重新登录')).toBeInTheDocument()

    // Click "Sign out and clear data"
    await user.click(screen.getByRole('button', { name: /退出登录并清除缓存数据/ }))

    await waitFor(() => {
      expect(clearSpy).toHaveBeenCalledTimes(1)
      expect(disconnectSpy).toHaveBeenCalled()
      expect(useAuthStore.getState().authStatus).toBe('unauthenticated')
      expect(screen.getByRole('button', { name: /登录管理面板/ })).toBeInTheDocument()
    })
  })

  it('displays a plain-language HTTPS hint on LoginScreen when passkeyRegistered is true and WebAuthn is unsupported', () => {
    vi.spyOn(webauthn, 'isWebAuthnSupported').mockReturnValue(false)
    resetAuthStore({
      authStatus: 'unauthenticated',
      authenticated: false,
      authMethod: 'none',
      passkeyRegistered: true,
      passkeySupported: true,
    })

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <LoginScreen />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(screen.getByText(/Passkey 登录需要 HTTPS 安全连接或受支持的浏览器/)).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /使用 Passkey \/ 1Password 登录/ }),
    ).not.toBeInTheDocument()
  })
})

describe('Capability gating in SettingsPage and AccountPage', () => {
  let fetchHandle: ApiFetchMockHandle | null = null

  afterEach(() => {
    fetchHandle?.restore()
    fetchHandle = null
    vi.restoreAllMocks()
  })

  function renderPage(ui: React.ReactElement, path: string) {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
    })
    return render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path={path} element={ui} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
  }

  it('disables Passkey registration and shows PILOT_ORIGIN notice in SettingsPage when passkeySupported is false', async () => {
    fetchHandle = installApiFetchMock()
    vi.spyOn(webauthn, 'isWebAuthnSupported').mockReturnValue(true)
    resetAuthStore({ passkeySupported: false })

    renderPage(<SettingsPage />, '/settings')

    expect(await screen.findByText('服务端未配置 PILOT_ORIGIN')).toBeInTheDocument()
    expect(screen.getByText(/服务端尚未配置 PILOT_ORIGIN/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /绑定新 Passkey/ })).toBeDisabled()
  })

  it('disables Passkey registration and shows distinct HTTPS/WebAuthn notice when passkeySupported is true but browser lacks WebAuthn', async () => {
    fetchHandle = installApiFetchMock()
    vi.spyOn(webauthn, 'isWebAuthnSupported').mockReturnValue(false)
    resetAuthStore({ passkeySupported: true })

    renderPage(<SettingsPage />, '/settings')

    expect(await screen.findByText('浏览器环境不支持 WebAuthn')).toBeInTheDocument()
    expect(
      screen.getByText(/当前浏览器不支持 WebAuthn 或页面未通过 HTTPS 安全连接访问/),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /绑定新 Passkey/ })).toBeDisabled()
  })

  it('disables OAuth and logout buttons with mock-mode notice in AccountPage when health.provider is mock', async () => {
    fetchHandle = installApiFetchMock({ provider: 'mock' })
    const expiredAccount: Account = {
      id: 'acc_mock_expired',
      email: 'mock-operator@example.com',
      status: 'expired',
      balance_cu: 88.5,
      rate: { source: 'estimated', cu_per_hour: 2.5, observed_at: new Date().toISOString() },
      assignment_count: 0,
      sampled_at: new Date().toISOString(),
    }
    const mockPage: Page<Account> = { items: [expiredAccount], total: 1 }
    vi.spyOn(api, 'getAccounts').mockResolvedValueOnce(mockPage)

    renderPage(<AccountPage />, '/account')

    expect(await screen.findByText(/当前后端运行在模拟模式（mock）/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Google OAuth 登录/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /退出登录/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /重新授权/ })).toBeDisabled()
  })

  it('disables empty-state authorization button in AccountPage when health.provider is mock', async () => {
    fetchHandle = installApiFetchMock({ provider: 'mock' })
    vi.spyOn(api, 'getAccounts').mockResolvedValueOnce({ items: [], total: 0 })

    renderPage(<AccountPage />, '/account')

    expect(await screen.findByText(/当前后端运行在模拟模式（mock）/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Google OAuth 登录/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /立即授权登录/ })).toBeDisabled()
  })

  it('enables OAuth and logout buttons in AccountPage when health.provider is colab', async () => {
    fetchHandle = installApiFetchMock({ provider: 'colab' })

    renderPage(<AccountPage />, '/account')

    expect(await screen.findByRole('button', { name: /Google OAuth 登录/ })).toBeEnabled()
    expect(screen.getByRole('button', { name: /退出登录/ })).toBeEnabled()
    expect(screen.queryByText(/当前后端运行在模拟模式/)).not.toBeInTheDocument()
  })
})
