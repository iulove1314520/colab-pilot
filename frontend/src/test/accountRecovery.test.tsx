import * as React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/endpoints'
import { TopHeader } from '@/components/layout/TopHeader'
import { AccountPage } from '@/pages/AccountPage'
import type { Account } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

function renderWithProviders(ui: React.ReactElement, initialEntries = ['/account']) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}

function makeAccount(status: Account['status']): Account {
  return {
    id: 'acc_8f3a9c21',
    email: 'researcher@example.com',
    status,
    balance_cu: status === 'connected' ? 82.5 : null,
    rate: {
      source: status === 'connected' ? 'provider_reported' : 'unavailable',
      cu_per_hour: status === 'connected' ? 2.5 : null,
      observed_at: status === 'connected' ? '2027-01-02T05:00:00Z' : null,
    },
    assignment_count: status === 'connected' ? 1 : null,
    sampled_at: status === 'connected' ? '2027-01-02T05:00:00Z' : null,
  }
}

describe('Degraded account status and OAuth recovery UI', () => {
  let fetchHandle: ApiFetchMockHandle | null = null

  afterEach(() => {
    fetchHandle?.restore()
    fetchHandle = null
    vi.restoreAllMocks()
  })

  it('renders expired account card with danger recovery alert and completes OAuth re-authorization', async () => {
    const user = userEvent.setup()
    fetchHandle = installApiFetchMock({ provider: 'colab', dashboardSession: null })
    vi.spyOn(api, 'getAccounts').mockResolvedValue({
      total: 1,
      items: [makeAccount('expired')],
    })
    const startSpy = vi.spyOn(api, 'startGoogleOAuth').mockResolvedValue({
      flow_id: 'flow_reauth_01',
      authorization_url: 'https://accounts.google.com/o/oauth2/auth?state=reauth',
      expires_at: '2027-01-02T05:15:00Z',
    })
    const completeSpy = vi.spyOn(api, 'completeGoogleOAuth').mockResolvedValue(
      makeAccount('connected'),
    )
    const openSpy = vi.spyOn(window, 'open').mockReturnValue({} as Window)

    renderWithProviders(<AccountPage />)

    expect(await screen.findByText('researcher@example.com')).toBeInTheDocument()
    expect(screen.getByText('授权已失效')).toBeInTheDocument()
    expect(screen.getByText(/暂无最新采样/)).toBeInTheDocument()
    expect(screen.getAllByText('不可用').length).toBeGreaterThanOrEqual(3)

    const alert = screen.getByRole('alert')
    expect(within(alert).getByText(/Google 授权已失效/)).toBeInTheDocument()

    await user.click(within(alert).getByRole('button', { name: '重新授权' }))

    expect(startSpy).toHaveBeenCalledTimes(1)
    expect(openSpy).toHaveBeenCalledWith(
      'https://accounts.google.com/o/oauth2/auth?state=reauth',
      '_blank',
      'noopener,noreferrer',
    )

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).queryByText('浏览器已拦截授权弹窗')).not.toBeInTheDocument()

    await user.type(within(dialog).getByLabelText('一次性授权码'), 'one-time-code-123')
    await user.click(within(dialog).getByRole('button', { name: '提交完成授权' }))

    await waitFor(() => {
      expect(completeSpy).toHaveBeenCalledWith({
        flow_id: 'flow_reauth_01',
        code: 'one-time-code-123',
      })
    })
  })

  it('separates unavailable account state with warning banner, retry sync, and secondary re-auth action', async () => {
    const user = userEvent.setup()
    fetchHandle = installApiFetchMock({ provider: 'colab', dashboardSession: null })
    const getAccountsSpy = vi.spyOn(api, 'getAccounts').mockResolvedValue({
      total: 1,
      items: [makeAccount('unavailable')],
    })

    renderWithProviders(<AccountPage />)

    expect(await screen.findByText('状态不可用')).toBeInTheDocument()
    const statusBanner = screen.getByRole('status')
    expect(within(statusBanner).getByText(/暂时无法连接 Google Colab 接口/)).toBeInTheDocument()
    expect(screen.queryByText(/Google 授权已失效/)).not.toBeInTheDocument()

    await user.click(within(statusBanner).getByRole('button', { name: /重试同步/ }))
    await waitFor(() => {
      expect(getAccountsSpy).toHaveBeenCalledTimes(2)
    })

    expect(within(statusBanner).getByRole('button', { name: '重新授权' })).toBeEnabled()
  })

  it('keeps OAuth toolbar and code-exchange dialog mounted when useAccounts() fails with a transport error', async () => {
    const user = userEvent.setup()
    fetchHandle = installApiFetchMock({ provider: 'colab', dashboardSession: null })
    vi.spyOn(api, 'getAccounts').mockRejectedValue(new Error('503 upstream timeout'))
    vi.spyOn(api, 'startGoogleOAuth').mockResolvedValue({
      flow_id: 'flow_recover_02',
      authorization_url: 'https://accounts.google.com/o/oauth2/auth?state=recover',
      expires_at: '2027-01-02T05:15:00Z',
    })
    vi.spyOn(window, 'open').mockReturnValue({} as Window)

    renderWithProviders(<AccountPage />)

    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText('Google 账号状态加载失败')).toBeInTheDocument()
    expect(within(alert).getByText('503 upstream timeout')).toBeInTheDocument()
    expect(screen.queryByText('尚未连接 Google 账号')).not.toBeInTheDocument()

    const loginBtn = screen.getByRole('button', { name: /Google OAuth 登录/ })
    expect(loginBtn).toBeEnabled()
    await user.click(loginBtn)

    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })

  it('shows inline popup-blocked notice and direct authorization link when window.open returns null', async () => {
    const user = userEvent.setup()
    fetchHandle = installApiFetchMock({ provider: 'colab', dashboardSession: null })
    vi.spyOn(api, 'getAccounts').mockResolvedValue({
      total: 1,
      items: [makeAccount('expired')],
    })
    vi.spyOn(api, 'startGoogleOAuth').mockResolvedValue({
      flow_id: 'flow_blocked_03',
      authorization_url: 'https://accounts.google.com/o/oauth2/auth?state=blocked',
      expires_at: '2027-01-02T05:15:00Z',
    })
    vi.spyOn(window, 'open').mockReturnValue(null)

    renderWithProviders(<AccountPage />)

    const alert = await screen.findByRole('alert')
    await user.click(within(alert).getByRole('button', { name: '重新授权' }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('浏览器已拦截授权弹窗')).toBeInTheDocument()
    const directLink = within(dialog).getByRole('link', { name: /打开 Google 授权页/ })
    expect(directLink).toHaveAttribute(
      'href',
      'https://accounts.google.com/o/oauth2/auth?state=blocked',
    )
  })

  it.each([
    {
      label: 'connected',
      items: [makeAccount('connected')],
      expectedText: 'researcher@example.com',
      expectedAria: /Google 账号已连接：researcher@example\.com/,
    },
    {
      label: 'expired',
      items: [makeAccount('expired')],
      expectedText: '授权已失效',
      expectedAria: /Google 授权已失效（researcher@example\.com）/,
    },
    {
      label: 'unavailable',
      items: [makeAccount('unavailable')],
      expectedText: '状态不可用',
      expectedAria: /Google 账号状态不可用（researcher@example\.com）/,
    },
    {
      label: 'none',
      items: [],
      expectedText: '未授权 Google',
      expectedAria: /未授权 Google 账号，前往连接/,
    },
  ])(
    'renders distinct TopHeader status badge and aria-label for $label account state',
    async ({ items, expectedText, expectedAria }) => {
      fetchHandle = installApiFetchMock({ provider: 'colab', dashboardSession: null })
      vi.spyOn(api, 'getAccounts').mockResolvedValue({
        total: items.length,
        items,
      })

      renderWithProviders(<TopHeader />, ['/account'])

      const link = await screen.findByRole('link', { name: expectedAria })
      expect(within(link).getByText(expectedText)).toBeInTheDocument()
    },
  )
})
