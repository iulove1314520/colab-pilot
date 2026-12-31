import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/endpoints'
import { AppShell } from '@/components/layout/AppShell'
import { ErrorBoundary, RootErrorFallback } from '@/components/ui/ErrorBoundary'
import { AnalyticsPage } from '@/pages/AnalyticsPage'
import { DashboardPage } from '@/pages/DashboardPage'
import { SettingsPage } from '@/pages/SettingsPage'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
}

function renderWithProviders(ui: React.ReactElement, initialEntries: string[] = ['/']) {
  const queryClient = createTestQueryClient()
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}

function ThrowOnDemand({ shouldThrow, message }: { shouldThrow: boolean; message: string }) {
  if (shouldThrow) {
    throw new Error(message)
  }
  return <div>healthy-route-content</div>
}

describe('Layered error boundaries and per-panel retry recovery', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('renders ErrorState instead of infinite skeleton when SettingsPage query fails and recovers on retry', async () => {
    const user = userEvent.setup()
    const realGetSettings = api.getSettings.bind(api)
    const getSettingsSpy = vi
      .spyOn(api, 'getSettings')
      .mockRejectedValueOnce(new Error('Settings backend unavailable'))
      .mockImplementation(() => realGetSettings())

    renderWithProviders(<SettingsPage />, ['/settings'])

    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText('数据加载失败')).toBeInTheDocument()
    expect(within(alert).getByText('Settings backend unavailable')).toBeInTheDocument()

    await user.click(within(alert).getByRole('button', { name: /重新加载/ }))

    expect(await screen.findByText('默认调度与成本保护配置 (Settings)')).toBeInTheDocument()
    expect(getSettingsSpy).toHaveBeenCalledTimes(2)
  })

  it('catches uncaught root render errors with standalone RootErrorFallback and triggers reload', async () => {
    const user = userEvent.setup()
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const onReload = vi.fn()
    const onError = vi.fn()

    try {
      render(
        <ErrorBoundary
          onError={onError}
          fallback={({ error }) => <RootErrorFallback error={error} onReload={onReload} />}
        >
          <ThrowOnDemand shouldThrow message="Root shell crash" />
        </ErrorBoundary>,
      )

      const alert = screen.getByRole('alert')
      expect(within(alert).getByText('应用发生未预期错误')).toBeInTheDocument()
      expect(within(alert).getByText('Root shell crash')).toBeInTheDocument()
      expect(onError).toHaveBeenCalledTimes(1)

      await user.click(within(alert).getByRole('button', { name: /重新加载/ }))
      expect(onReload).toHaveBeenCalledTimes(1)
    } finally {
      consoleSpy.mockRestore()
    }
  })

  it('keeps AppShell chrome usable when a route throws, supports in-place retry, and resets on route change', async () => {
    const user = userEvent.setup()
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    let shouldCrash = true

    function CrashableRoute() {
      return <ThrowOnDemand shouldThrow={shouldCrash} message="Route render exploded" />
    }

    try {
      renderWithProviders(
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/broken" element={<CrashableRoute />} />
            <Route path="/settings" element={<div>healthy-settings-target</div>} />
          </Route>
        </Routes>,
        ['/broken'],
      )

      // Sidebar and main fallback are both present
      expect(screen.getByRole('complementary', { name: '主导航栏' })).toBeInTheDocument()
      const main = screen.getByRole('main')
      const alert = within(main).getByRole('alert')
      expect(within(alert).getByText('当前页面渲染异常')).toBeInTheDocument()
      expect(within(alert).getByText('Route render exploded')).toBeInTheDocument()

      // Navigating to another route via Sidebar resets the route boundary automatically
      const sidebar = screen.getByRole('complementary', { name: '主导航栏' })
      await user.click(within(sidebar).getByRole('link', { name: /系统设置/ }))
      expect(await screen.findByText('healthy-settings-target')).toBeInTheDocument()
      expect(within(main).queryByRole('alert')).not.toBeInTheDocument()

      // Verify in-place retry resets ErrorBoundary when the route recovers
      const { unmount } = render(
        <ErrorBoundary title="局部异常">
          <CrashableRoute />
        </ErrorBoundary>,
      )
      expect(screen.getByText('局部异常')).toBeInTheDocument()
      shouldCrash = false
      await user.click(screen.getByRole('button', { name: /重新加载/ }))
      expect(screen.getByText('healthy-route-content')).toBeInTheDocument()
      unmount()
    } finally {
      consoleSpy.mockRestore()
    }
  })

  it('surfaces inline error banners with retry for failed AnalyticsPage secondary queries while keeping healthy panels visible', async () => {
    const user = userEvent.setup()
    const realGetAnalytics = api.getAnalytics.bind(api)
    let failDay = true
    let failMonth = true
    let failHeatmap = true

    const analyticsSpy = vi.spyOn(api, 'getAnalytics').mockImplementation((params) => {
      if (params.group_by === 'day' && failDay) {
        return Promise.reject(new Error('Daily analytics timeout'))
      }
      if (params.group_by === 'month' && failMonth) {
        return Promise.reject(new Error('Monthly analytics 503'))
      }
      if (params.group_by === 'weekday_hour' && failHeatmap) {
        return Promise.reject(new Error('Heatmap aggregation failed'))
      }
      return realGetAnalytics(params)
    })

    renderWithProviders(<AnalyticsPage />, ['/analytics'])

    // Healthy GPU summary KPIs and breakdown table stay visible
    expect(await screen.findByText('已知实测消费')).toBeInTheDocument()
    expect(screen.getByText('各 GPU 型号消费占比与调度表现')).toBeInTheDocument()

    // All three secondary panels render inline error banners with retry
    expect(screen.getByText('每日消费趋势加载失败')).toBeInTheDocument()
    expect(screen.getByText('Daily analytics timeout')).toBeInTheDocument()
    expect(screen.getByText('每月消费统计加载失败')).toBeInTheDocument()
    expect(screen.getByText('Monthly analytics 503')).toBeInTheDocument()
    expect(screen.getByText('申请成功率热力图加载失败')).toBeInTheDocument()
    expect(screen.getByText('Heatmap aggregation failed')).toBeInTheDocument()

    // Retry only the heatmap query and verify recovery while other banners remain
    failHeatmap = false
    const heatmapBanner = screen.getByText('申请成功率热力图加载失败').closest('[role="alert"]')!
    await user.click(within(heatmapBanner as HTMLElement).getByRole('button', { name: /重试/ }))

    await waitFor(() => {
      expect(screen.queryByText('申请成功率热力图加载失败')).not.toBeInTheDocument()
    })
    expect(screen.getByText('每日消费趋势加载失败')).toBeInTheDocument()
    expect(screen.getByText('每月消费统计加载失败')).toBeInTheDocument()

    // Retry daily and monthly panels
    failDay = false
    failMonth = false
    const dayBanner = screen.getByText('每日消费趋势加载失败').closest('[role="alert"]')!
    await user.click(within(dayBanner as HTMLElement).getByRole('button', { name: /重试/ }))
    const monthBanner = screen.getByText('每月消费统计加载失败').closest('[role="alert"]')!
    await user.click(within(monthBanner as HTMLElement).getByRole('button', { name: /重试/ }))

    await waitFor(() => {
      expect(screen.queryByText('每日消费趋势加载失败')).not.toBeInTheDocument()
      expect(screen.queryByText('每月消费统计加载失败')).not.toBeInTheDocument()
    })
    expect(analyticsSpy).toHaveBeenCalled()
  })

  it('surfaces inline error banners with retry for failed DashboardPage secondary queries instead of EmptyState or zero counts', async () => {
    const user = userEvent.setup()
    const realGetDashboard = api.getDashboard.bind(api)
    const realGetSessions = api.getSessions.bind(api)
    const realGetAnalytics = api.getAnalytics.bind(api)
    const realGetHistory = api.getHistory.bind(api)

    let failSessions = true
    let failAnalytics = true
    let failHistory = true

    // Make dashboard.session null so primarySession relies on sessionsPage
    vi.spyOn(api, 'getDashboard').mockImplementation(async () => {
      const dash = await realGetDashboard()
      return { ...dash, session: null }
    })
    vi.spyOn(api, 'getSessions').mockImplementation((limit, offset) =>
      failSessions
        ? Promise.reject(new Error('Sessions endpoint failed'))
        : realGetSessions(limit, offset),
    )
    vi.spyOn(api, 'getAnalytics').mockImplementation((params) =>
      failAnalytics
        ? Promise.reject(new Error('Day trend endpoint failed'))
        : realGetAnalytics(params),
    )
    vi.spyOn(api, 'getHistory').mockImplementation((params) =>
      failHistory
        ? Promise.reject(new Error('History endpoint failed'))
        : realGetHistory(params),
    )

    renderWithProviders(<DashboardPage />, ['/'])

    // Healthy primary KPI cards remain visible
    expect(await screen.findByText('剩余 CU')).toBeInTheDocument()
    expect(screen.getByText('当前 CU/h')).toBeInTheDocument()
    expect(screen.getByText('预计剩余时间')).toBeInTheDocument()

    // Failed secondary queries render inline banners instead of misleading EmptyState or zero count
    expect(await screen.findByText('实例列表加载失败')).toBeInTheDocument()
    expect(screen.getByText('实例状态加载失败')).toBeInTheDocument()
    expect(screen.getByText('近期算力消费曲线加载失败')).toBeInTheDocument()
    expect(screen.getByText('最近运行记录加载失败')).toBeInTheDocument()

    expect(screen.queryByText('暂无算力消费采样')).not.toBeInTheDocument()
    expect(screen.queryByText('暂无运行中的 GPU')).not.toBeInTheDocument()
    expect(screen.queryByText('暂无历史记录')).not.toBeInTheDocument()

    // Retry each failed section and verify recovery
    failSessions = false
    const sessionsBanner = screen.getByText('实例列表加载失败').closest('[role="alert"]')!
    await user.click(within(sessionsBanner as HTMLElement).getByRole('button', { name: /重试/ }))
    await waitFor(() => {
      expect(screen.queryByText('实例列表加载失败')).not.toBeInTheDocument()
      expect(screen.queryByText('实例状态加载失败')).not.toBeInTheDocument()
    })

    failAnalytics = false
    const trendBanner = screen.getByText('近期算力消费曲线加载失败').closest('[role="alert"]')!
    await user.click(within(trendBanner as HTMLElement).getByRole('button', { name: /重试/ }))
    await waitFor(() => {
      expect(screen.queryByText('近期算力消费曲线加载失败')).not.toBeInTheDocument()
    })

    failHistory = false
    const historyBanner = screen.getByText('最近运行记录加载失败').closest('[role="alert"]')!
    await user.click(within(historyBanner as HTMLElement).getByRole('button', { name: /重试/ }))
    await waitFor(() => {
      expect(screen.queryByText('最近运行记录加载失败')).not.toBeInTheDocument()
    })
  })
})
