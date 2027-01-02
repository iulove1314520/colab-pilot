import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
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

    // Network error -> backend_unreachable screen with localized Chinese copy instead of raw English leak
    expect(await screen.findByText('无法连接到后端服务')).toBeInTheDocument()
    expect(screen.getByText('网络连接异常，请检查网络或稍后重试')).toBeInTheDocument()
    expect(screen.queryByText(/Failed to fetch/i)).not.toBeInTheDocument()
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

  it('shows invalid Operator Token copy on LoginScreen HTTP 401 without marking session expired', async () => {
    const user = userEvent.setup()
    fetchHandle = installApiFetchMock()
    resetAuthStore({
      authStatus: 'unauthenticated',
      authenticated: false,
      authMethod: 'none',
      passkeyRegistered: false,
      passkeySupported: false,
    })

    fetchHandle.fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 'unauthorized', message: 'invalid token' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <LoginScreen />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await user.type(screen.getByLabelText('Operator Token'), 'wrong-token')
    await user.click(screen.getByRole('button', { name: /登录管理面板/ }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Operator Token 无效，请检查后重试。')
    expect(alert).not.toHaveTextContent('登录状态已失效')
    expect(useAuthStore.getState().authStatus).toBe('unauthenticated')
    expect(useAuthStore.getState().lastAuthError).toBeNull()
  })

  it('shows invalid Operator Token copy in ReauthModal when re-auth token fails with HTTP 401', async () => {
    const user = userEvent.setup()
    fetchHandle = installApiFetchMock()
    resetAuthStore({
      authStatus: 'session_expired',
      authenticated: false,
      authMethod: 'none',
      lastAuthError: '管理端登录状态已失效，请重新登录。',
      passkeyRegistered: false,
      passkeySupported: false,
    })

    fetchHandle.fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 'unauthorized', message: 'invalid token' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <AuthGate enforceGate>
            <div>Protected workspace</div>
          </AuthGate>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(screen.getByRole('alert')).toHaveTextContent('管理端登录状态已失效，请重新登录。')

    await user.type(screen.getByLabelText('Operator Token'), 'bad-reauth-token')
    await user.click(screen.getByRole('button', { name: /重新验证并继续/ }))

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Operator Token 无效，请检查后重试。')
    })
    expect(useAuthStore.getState().authStatus).toBe('session_expired')
  })

  it('shows Passkey failure copy on LoginScreen when passkey verify returns HTTP 401', async () => {
    const user = userEvent.setup()
    fetchHandle = installApiFetchMock()
    vi.spyOn(webauthn, 'isWebAuthnSupported').mockReturnValue(true)
    vi.spyOn(webauthn, 'parseRequestOptionsFromJSON').mockReturnValue({
      challenge: new Uint8Array([1, 2, 3]),
    })
    vi.spyOn(webauthn, 'serializeAssertionCredential').mockReturnValue({
      id: 'cred-1',
      rawId: 'cred-1',
      type: 'public-key',
      response: {},
    })

    const originalCredentials = Object.getOwnPropertyDescriptor(navigator, 'credentials')
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: {
        get: vi.fn().mockResolvedValue({ id: 'cred-1' } as unknown as PublicKeyCredential),
      },
    })

    try {
      resetAuthStore({
        authStatus: 'unauthenticated',
        authenticated: false,
        authMethod: 'none',
        passkeyRegistered: true,
        passkeySupported: true,
      })

      fetchHandle.fetchMock
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ challenge: 'AQID' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ code: 'unauthorized', message: 'passkey verify failed' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          }),
        )

      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <LoginScreen />
          </MemoryRouter>
        </QueryClientProvider>,
      )

      await user.click(screen.getByRole('button', { name: /使用 Passkey \/ 1Password 登录/ }))

      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent('Passkey 验证失败，请重试。')
      expect(alert).not.toHaveTextContent('登录状态已失效')
      expect(useAuthStore.getState().authStatus).toBe('unauthenticated')
    } finally {
      if (originalCredentials) {
        Object.defineProperty(navigator, 'credentials', originalCredentials)
      } else {
        delete (navigator as unknown as { credentials?: unknown }).credentials
      }
    }
  })

  it('preserves login HTTP 429 rate-limit copy with Retry-After and non-401 error formatting', async () => {
    const user = userEvent.setup()
    fetchHandle = installApiFetchMock()
    resetAuthStore({
      authStatus: 'unauthenticated',
      authenticated: false,
      authMethod: 'none',
      passkeyRegistered: false,
      passkeySupported: false,
    })

    fetchHandle.fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 'rate_limited', message: 'too many requests' }), {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            'Retry-After': '45',
          },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 'internal_error', message: 'internal_error' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        }),
      )

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <LoginScreen />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await user.type(screen.getByLabelText('Operator Token'), 'some-token')
    await user.click(screen.getByRole('button', { name: /登录管理面板/ }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '请求过于频繁，请稍后再试（约 45 秒后可重试）',
    )

    await user.click(screen.getByRole('button', { name: /登录管理面板/ }))

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('服务端发生内部错误，请稍后重试')
    })
  })

  it('preserves unauthorized session-expiry copy and markSessionExpired on authenticated routes', async () => {
    fetchHandle = installApiFetchMock()
    resetAuthStore()

    fetchHandle.fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 'unauthorized', message: 'session expired' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    let caughtError: unknown = null
    try {
      await apiRequest('/dashboard')
    } catch (err) {
      caughtError = err
    }

    expect(caughtError).toBeInstanceOf(ApiError)
    expect((caughtError as ApiError).status).toBe(401)
    expect((caughtError as ApiError).code).toBe('unauthorized')
    expect((caughtError as ApiError).message).toBe('登录状态已失效，请重新登录')
    expect(useAuthStore.getState().authStatus).toBe('session_expired')
    expect(useAuthStore.getState().lastAuthError).toBe('管理端登录状态已失效，请重新登录。')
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
    const routePath = path.split('?')[0]
    return render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path={routePath} element={ui} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
  }

  it('disables Passkey registration and shows PILOT_ORIGIN notice in SettingsPage when passkeySupported is false', async () => {
    fetchHandle = installApiFetchMock()
    vi.spyOn(webauthn, 'isWebAuthnSupported').mockReturnValue(true)
    resetAuthStore({ passkeySupported: false })

    renderPage(<SettingsPage />, '/settings?tab=security')

    expect(await screen.findByText('服务端未配置 PILOT_ORIGIN')).toBeInTheDocument()
    expect(screen.getByText(/服务端尚未配置 PILOT_ORIGIN/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /绑定新 Passkey/ })).toBeDisabled()
  })

  it('disables Passkey registration and shows distinct HTTPS/WebAuthn notice when passkeySupported is true but browser lacks WebAuthn', async () => {
    fetchHandle = installApiFetchMock()
    vi.spyOn(webauthn, 'isWebAuthnSupported').mockReturnValue(false)
    resetAuthStore({ passkeySupported: true })

    renderPage(<SettingsPage />, '/settings?tab=security')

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
