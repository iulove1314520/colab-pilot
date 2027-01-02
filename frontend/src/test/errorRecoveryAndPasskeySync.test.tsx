import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, apiRequest } from '@/api/client'
import { api } from '@/api/endpoints'
import { LoginScreen } from '@/components/auth/LoginGate'
import { DeploymentProgressPanel } from '@/components/deploy/DeploymentProgressPanel'
import { TaskDiagnosticsBody } from '@/components/scheduler/TaskDiagnosticsBody'
import { AccountSettingsTab } from '@/components/settings/AccountSettingsTab'
import { SecuritySettingsTab } from '@/components/settings/SecuritySettingsTab'
import { TelegramSettingsTab } from '@/components/settings/TelegramSettingsTab'
import { ERROR_CODE_LABELS, formatApiError } from '@/lib/domainLabels'
import { DeployPage } from '@/pages/DeployPage'
import { SchedulerPage } from '@/pages/SchedulerPage'
import { SessionsPage } from '@/pages/SessionsPage'
import { TemplatesPage } from '@/pages/TemplatesPage'
import { useAuthStore } from '@/stores/authStore'
import type { Deployment, PasskeySummary, Task } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

function renderWithProviders(ui: React.ReactElement, initialEntries: string[] = ['/']) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}

function createSampleTask(): Task {
  return {
    id: 'task_diag_1',
    account_id: 'acc_1',
    policy: {
      priority: [{ gpu: 'A100', min_vram_mib: 40000 }],
      min_vram_mib: 40000,
      max_cu_per_hour: null,
      max_wait_seconds: 3600,
      retry: { initial_seconds: 60, cap_seconds: 180, multiplier: 2, jitter_fraction: 0.2 },
    },
    template_id: null,
    status: 'waiting',
    created_at: '2026-01-01T00:00:00Z',
    deadline: '2026-01-01T01:00:00Z',
    next_attempt_at: null,
    attempts: 1,
    current_gpu: 'A100',
    session_id: null,
    error: null,
    finished_at: null,
  }
}

function createSampleDeployment(): Deployment {
  return {
    id: 'dep_diag_1',
    session_id: 'sess_1',
    template_id: 'tpl_comfyui',
    configuration: {
      name: 'ComfyUI Default',
      kind: 'comfyui',
      parameters: {},
      plugin: null,
    },
    status: 'running',
    stages: [],
    error: null,
    created_at: '2026-01-01T00:00:00Z',
    finished_at: null,
  }
}

function stubWebAuthnCreate() {
  const originalPublicKey = window.PublicKeyCredential
  const originalCredentials = navigator.credentials
  Object.defineProperty(window, 'PublicKeyCredential', {
    configurable: true,
    value: function PublicKeyCredential() {},
  })
  const createSpy = vi.fn().mockResolvedValue({
    id: 'cred_1',
    rawId: new Uint8Array([1, 2, 3]).buffer,
    type: 'public-key',
    response: {
      clientDataJSON: new Uint8Array([4, 5]).buffer,
      attestationObject: new Uint8Array([6, 7]).buffer,
      getTransports: () => ['internal'],
    },
  })
  Object.defineProperty(navigator, 'credentials', {
    configurable: true,
    value: { create: createSpy, get: vi.fn() },
  })
  return () => {
    Object.defineProperty(window, 'PublicKeyCredential', {
      configurable: true,
      value: originalPublicKey,
    })
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: originalCredentials,
    })
  }
}

describe('Diagnostic & Passkey query error recovery banners', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
    useAuthStore.setState({
      authStatus: 'authenticated',
      authenticated: true,
      authMethod: 'cookie',
      passkeyRegistered: false,
      passkeySupported: true,
      outageError: null,
      lastAuthError: null,
    })
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('surfaces retry banners in TaskDiagnosticsBody when task logs and attempts fail, then recovers on retry', async () => {
    const user = userEvent.setup()
    let failLogs = true
    let failAttempts = true

    vi.spyOn(api, 'getTaskLogs').mockImplementation(() =>
      failLogs
        ? Promise.reject(new ApiError('rate_limited', 429, 'rate_limited', null, 30))
        : Promise.resolve({
            items: [
              {
                id: 'log_1',
                resource_id: 'task_diag_1',
                at: '2026-01-01T00:00:01Z',
                level: 'info',
                gpu: 'A100',
                code: null,
                message: '已恢复调度器日志',
              },
            ],
            total: 1,
          }),
    )
    vi.spyOn(api, 'getTaskAttempts').mockImplementation(() =>
      failAttempts
        ? Promise.reject(new TypeError('Failed to fetch'))
        : Promise.resolve({
            items: [
              {
                id: 'att_1',
                task_id: 'task_diag_1',
                number: 1,
                gpu: 'A100',
                status: 'waiting',
                error: null,
                started_at: '2026-01-01T00:00:00Z',
                finished_at: null,
                next_attempt_at: null,
                allocated_gpu: null,
                vram_mib: null,
                observed_count: null,
              },
            ],
            total: 1,
          }),
    )

    renderWithProviders(<TaskDiagnosticsBody task={createSampleTask()} isTaskInFlight />)

    expect(await screen.findByText('调度器实时日志加载失败')).toBeInTheDocument()
    expect(screen.getByText(/请求过于频繁，请稍后再试（约 30 秒后可重试）/)).toBeInTheDocument()
    expect(screen.getByText('尝试记录加载失败')).toBeInTheDocument()
    expect(screen.getByText(ERROR_CODE_LABELS.network_error)).toBeInTheDocument()
    expect(screen.queryByText('暂无日志输出')).not.toBeInTheDocument()
    expect(screen.queryByText(/暂无尝试记录/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Failed to fetch/i)).not.toBeInTheDocument()

    failLogs = false
    const logBanner = screen.getByText('调度器实时日志加载失败').closest('[role="alert"]')!
    await user.click(within(logBanner as HTMLElement).getByRole('button', { name: /重试/ }))
    expect(await screen.findByText('已恢复调度器日志')).toBeInTheDocument()

    failAttempts = false
    const attemptsBanner = screen.getByText('尝试记录加载失败').closest('[role="alert"]')!
    await user.click(within(attemptsBanner as HTMLElement).getByRole('button', { name: /重试/ }))
    expect(await screen.findByText('#1')).toBeInTheDocument()
  })

  it('surfaces retry banner in SessionsPage when session logs fail instead of empty log copy', async () => {
    const user = userEvent.setup()
    let failLogs = true

    vi.spyOn(api, 'getSessionLogs').mockImplementation(() =>
      failLogs
        ? Promise.reject(new ApiError('forbidden', 403, 'forbidden'))
        : Promise.resolve({
            items: [
              {
                id: 'slog_1',
                resource_id: 'sess_1',
                at: '2026-01-01T00:00:01Z',
                level: 'info',
                gpu: null,
                code: null,
                message: '实例日志已恢复',
              },
            ],
            total: 1,
          }),
    )

    renderWithProviders(<SessionsPage />, ['/sessions'])

    expect(await screen.findByText(/实例日志 .*加载失败/)).toBeInTheDocument()
    expect(screen.getByText(ERROR_CODE_LABELS.forbidden)).toBeInTheDocument()
    expect(screen.queryByText('暂无日志输出')).not.toBeInTheDocument()

    failLogs = false
    const banner = screen.getByText(/实例日志 .*加载失败/).closest('[role="alert"]')!
    await user.click(within(banner as HTMLElement).getByRole('button', { name: /重试/ }))
    expect(await screen.findByText('实例日志已恢复')).toBeInTheDocument()
  })

  it('surfaces retry banner in DeploymentProgressPanel when deployment logs fail instead of empty log copy', async () => {
    const user = userEvent.setup()
    let failLogs = true

    vi.spyOn(api, 'getDeploymentLogs').mockImplementation(() =>
      failLogs
        ? Promise.reject(new TypeError('NetworkError when attempting to fetch resource.'))
        : Promise.resolve({
            items: [
              {
                id: 'dlog_1',
                resource_id: 'dep_diag_1',
                at: '2026-01-01T00:00:01Z',
                level: 'info',
                gpu: null,
                code: null,
                message: '部署日志已恢复',
              },
            ],
            total: 1,
          }),
    )

    renderWithProviders(
      <DeploymentProgressPanel
        deployment={createSampleDeployment()}
        isDeploymentActive={false}
        isCancelling={false}
        isRedeploying={false}
        onCancel={vi.fn()}
        onRedeploy={vi.fn()}
      />,
    )

    expect(await screen.findByText(/部署日志 .*加载失败/)).toBeInTheDocument()
    expect(screen.getByText(ERROR_CODE_LABELS.network_error)).toBeInTheDocument()
    expect(screen.queryByText('暂无日志输出')).not.toBeInTheDocument()
    expect(screen.queryByText(/NetworkError/i)).not.toBeInTheDocument()

    failLogs = false
    const banner = screen.getByText(/部署日志 .*加载失败/).closest('[role="alert"]')!
    await user.click(within(banner as HTMLElement).getByRole('button', { name: /重试/ }))
    expect(await screen.findByText('部署日志已恢复')).toBeInTheDocument()
  })

  it('surfaces retry banner in SecuritySettingsTab when usePasskeys fails instead of showing empty passkeys copy', async () => {
    const user = userEvent.setup()
    const realGetPasskeys = api.getPasskeys.bind(api)
    let failPasskeys = true

    vi.spyOn(api, 'getPasskeys').mockImplementation(() =>
      failPasskeys
        ? Promise.reject(new ApiError('provider_unavailable', 503, 'provider_unavailable'))
        : realGetPasskeys(),
    )

    renderWithProviders(<SecuritySettingsTab />)

    expect(await screen.findByText('Passkey 列表加载失败')).toBeInTheDocument()
    expect(screen.getByText(ERROR_CODE_LABELS.provider_unavailable)).toBeInTheDocument()
    expect(screen.queryByText(/尚未绑定任何 Passkey/)).not.toBeInTheDocument()

    failPasskeys = false
    const banner = screen.getByText('Passkey 列表加载失败').closest('[role="alert"]')!
    await user.click(within(banner as HTMLElement).getByRole('button', { name: /重试/ }))
    await waitFor(() => {
      expect(screen.queryByText('Passkey 列表加载失败')).not.toBeInTheDocument()
    })
  })
})

describe('Network/browser error normalization and ErrorState details', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('normalizes fetch TypeError and AbortError rejections into localized ApiError in apiRequest', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(apiRequest('/health')).rejects.toMatchObject({
      name: 'ApiError',
      status: 0,
      code: 'network_error',
      message: ERROR_CODE_LABELS.network_error,
    })

    const abortErr = new DOMException('The user aborted a request.', 'AbortError')
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(abortErr)
    await expect(apiRequest('/health')).rejects.toMatchObject({
      name: 'ApiError',
      status: 0,
      code: 'timeout',
      message: ERROR_CODE_LABELS.timeout,
    })
  })

  it('never leaks raw English browser network, abort, or JSON SyntaxError strings from formatApiError', () => {
    expect(formatApiError(new TypeError('Failed to fetch'), '默认提示')).toBe(
      ERROR_CODE_LABELS.network_error,
    )
    expect(
      formatApiError(new TypeError('NetworkError when attempting to fetch resource.'), '默认提示'),
    ).toBe(ERROR_CODE_LABELS.network_error)
    expect(formatApiError(new TypeError('Load failed'), '默认提示')).toBe(
      ERROR_CODE_LABELS.network_error,
    )
    expect(
      formatApiError(new DOMException('The user aborted a request.', 'AbortError'), '默认提示'),
    ).toBe(ERROR_CODE_LABELS.timeout)
    expect(
      formatApiError(new SyntaxError('Unexpected token < in JSON at position 0'), '导入失败：JSON 格式无效'),
    ).toBe('导入失败：JSON 格式无效')
  })

  it('uses localized network error copy in AccountSettingsTab and TelegramSettingsTab error toasts/banners', async () => {
    const toastSpy = vi.spyOn(toast, 'error').mockImplementation(() => '')
    vi.spyOn(api, 'getAccounts').mockRejectedValue(new TypeError('Failed to fetch'))

    const { unmount } = renderWithProviders(<AccountSettingsTab />)
    expect(await screen.findByText('Google 账号状态加载失败')).toBeInTheDocument()
    expect(screen.getByText(ERROR_CODE_LABELS.network_error)).toBeInTheDocument()
    expect(screen.queryByText(/Failed to fetch/i)).not.toBeInTheDocument()
    unmount()

    vi.spyOn(api, 'testTelegram').mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const user = userEvent.setup()
    renderWithProviders(<TelegramSettingsTab />)
    const testBtn = await screen.findByRole('button', { name: /发送测试消息/ })
    await user.click(testBtn)
    await waitFor(() => {
      expect(toastSpy).toHaveBeenCalledWith(ERROR_CODE_LABELS.network_error)
    })
  })

  it('passes real formatted 429/403/501 error details to ErrorState across DeployPage, TemplatesPage, SchedulerPage, SessionsPage, and TelegramSettingsTab', async () => {
    vi.spyOn(api, 'getPluginSchemas').mockRejectedValueOnce(
      new ApiError('unsupported', 501, 'unsupported'),
    )
    const r1 = renderWithProviders(<DeployPage />, ['/deploy'])
    expect(await screen.findByText(ERROR_CODE_LABELS.unsupported)).toBeInTheDocument()
    r1.unmount()

    vi.spyOn(api, 'getTemplates').mockRejectedValueOnce(
      new ApiError('rate_limited', 429, 'rate_limited', null, 45),
    )
    const r2 = renderWithProviders(<TemplatesPage />, ['/templates'])
    expect(await screen.findByText(/请求过于频繁，请稍后再试（约 45 秒后可重试）/)).toBeInTheDocument()
    r2.unmount()

    const gpusSpy = vi
      .spyOn(api, 'getGpus')
      .mockRejectedValue(new ApiError('forbidden', 403, 'forbidden'))
    const r3 = renderWithProviders(<SchedulerPage />, ['/scheduler'])
    expect(await screen.findByText(ERROR_CODE_LABELS.forbidden)).toBeInTheDocument()
    r3.unmount()
    gpusSpy.mockRestore()

    vi.spyOn(api, 'getSessions').mockRejectedValueOnce(
      new ApiError('rate_limited', 429, 'rate_limited', null, 20),
    )
    const r4 = renderWithProviders(<SessionsPage />, ['/sessions'])
    expect(await screen.findByText(/请求过于频繁，请稍后再试（约 20 秒后可重试）/)).toBeInTheDocument()
    r4.unmount()

    vi.spyOn(api, 'getTelegram').mockRejectedValueOnce(new ApiError('forbidden', 403, 'forbidden'))
    const r5 = renderWithProviders(<TelegramSettingsTab />)
    expect(await screen.findByText(ERROR_CODE_LABELS.forbidden)).toBeInTheDocument()
    r5.unmount()
  })
})

describe('Passkey registration/deletion synchronization with authStore and LoginScreen', () => {
  let fetchHandle: ApiFetchMockHandle
  let restoreWebAuthn: (() => void) | null = null

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
    restoreWebAuthn = stubWebAuthnCreate()
  })

  afterEach(() => {
    restoreWebAuthn?.()
    restoreWebAuthn = null
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('syncs authStore.passkeyRegistered to true after registering first Passkey so LoginScreen shows Passkey login after logout', async () => {
    const user = userEvent.setup()
    useAuthStore.setState({
      authStatus: 'authenticated',
      authenticated: true,
      authMethod: 'cookie',
      passkeyRegistered: false,
      passkeySupported: true,
      outageError: null,
      lastAuthError: null,
    })

    const storedPasskeys: PasskeySummary[] = []
    vi.spyOn(api, 'getPasskeys').mockImplementation(async () => ({
      items: [...storedPasskeys],
      total: storedPasskeys.length,
    }))
    vi.spyOn(api, 'getPasskeyRegisterOptions').mockResolvedValue({
      challenge: 'AQID',
      rp: { name: 'Colab Pilot', id: 'localhost' },
      user: { id: 'AQID', name: 'operator', displayName: 'Operator' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
    })
    vi.spyOn(api, 'verifyPasskeyRegister').mockImplementation(async (_cred, label) => {
      const created: PasskeySummary = {
        id: 'pk_new_1',
        label: label ?? '1Password Passkey',
        created_at: '2026-01-01T00:00:00Z',
        last_used_at: null,
      }
      storedPasskeys.push(created)
      return created
    })

    const settingsRender = renderWithProviders(<SecuritySettingsTab />)
    expect(await screen.findByText(/尚未绑定任何 Passkey/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /绑定新 Passkey/ }))
    await waitFor(() => {
      expect(useAuthStore.getState().passkeyRegistered).toBe(true)
    })
    settingsRender.unmount()

    useAuthStore.getState().markLoggedOut()
    renderWithProviders(<LoginScreen />)
    expect(
      screen.getByRole('button', { name: /使用 Passkey \/ 1Password 登录/ }),
    ).toBeInTheDocument()
  })

  it('syncs authStore.passkeyRegistered to false after deleting last Passkey so LoginScreen hides Passkey login after logout', async () => {
    const user = userEvent.setup()
    useAuthStore.setState({
      authStatus: 'authenticated',
      authenticated: true,
      authMethod: 'cookie',
      passkeyRegistered: true,
      passkeySupported: true,
      outageError: null,
      lastAuthError: null,
    })

    let storedPasskeys: PasskeySummary[] = [
      {
        id: 'pk_only_1',
        label: 'MacBook Touch ID',
        created_at: '2026-01-01T00:00:00Z',
        last_used_at: null,
      },
    ]
    vi.spyOn(api, 'getPasskeys').mockImplementation(async () => ({
      items: [...storedPasskeys],
      total: storedPasskeys.length,
    }))
    vi.spyOn(api, 'deletePasskey').mockImplementation(async (id) => {
      storedPasskeys = storedPasskeys.filter((pk) => pk.id !== id)
      return { id, ok: true }
    })

    const settingsRender = renderWithProviders(<SecuritySettingsTab />)
    expect(await screen.findByText('MacBook Touch ID')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /删除/ }))
    await user.click(await screen.findByRole('button', { name: '确认删除' }))

    await waitFor(() => {
      expect(useAuthStore.getState().passkeyRegistered).toBe(false)
    })
    settingsRender.unmount()

    useAuthStore.getState().markLoggedOut()
    renderWithProviders(<LoginScreen />)
    expect(
      screen.queryByRole('button', { name: /使用 Passkey \/ 1Password 登录/ }),
    ).not.toBeInTheDocument()
  })
})
