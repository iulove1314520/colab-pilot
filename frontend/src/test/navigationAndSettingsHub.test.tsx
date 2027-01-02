import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/endpoints'
import { AppRoutes } from '@/App'
import { MobileBottomNav, MobileDrawer } from '@/components/layout/MobileNav'
import { Sidebar } from '@/components/layout/Sidebar'
import { TopHeader } from '@/components/layout/TopHeader'
import { useUiStore } from '@/stores/uiStore'
import type { Account, Task } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

function LocationProbe() {
  const location = useLocation()
  return (
    <div data-testid="location-probe">
      {location.pathname}
      {location.search}
      {location.hash}
    </div>
  )
}

function renderAppAt(route: string) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>
        <AppRoutes />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function renderWithProviders(ui: React.ReactElement, route = '/') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}

function makeRunningTask(): Task {
  const iso = new Date().toISOString()
  return {
    id: 'task_sidebar_01',
    account_id: 'acc_primary',
    policy: {
      priority: [{ gpu: 'L4', min_vram_mib: 0 }],
      min_vram_mib: 0,
      max_cu_per_hour: null,
      max_wait_seconds: 3600,
      retry: {
        initial_seconds: 60,
        cap_seconds: 180,
        multiplier: 2,
        jitter_fraction: 0.2,
      },
    },
    template_id: null,
    status: 'requesting',
    created_at: iso,
    deadline: iso,
    next_attempt_at: null,
    attempts: 1,
    current_gpu: 'L4',
    session_id: null,
    error: null,
    finished_at: null,
  }
}

describe('Grouped navigation, unified settings hub, PageHeader, and mobile chrome', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
    useUiStore.setState({
      mobileDrawerOpen: false,
      sidebarCollapsed: false,
      theme: 'dark',
      resolvedTheme: 'dark',
    })
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
    useUiStore.setState({ mobileDrawerOpen: false, sidebarCollapsed: false })
  })

  it('renders four semantic Sidebar groups with live indicators and collapses cleanly with accessible tooltips', async () => {
    fetchHandle.restore()
    fetchHandle = installApiFetchMock({ dashboardTask: makeRunningTask() })
    const expiredAccount: Account = {
      id: 'acc_expired',
      email: 'expired@example.com',
      status: 'expired',
      balance_cu: null,
      rate: { source: 'unavailable', cu_per_hour: null, observed_at: null },
      assignment_count: 0,
      sampled_at: null,
    }
    vi.spyOn(api, 'getAccounts').mockResolvedValue({ items: [expiredAccount], total: 1 })

    renderWithProviders(<Sidebar />)

    const sidebar = screen.getByRole('complementary', { name: '主导航栏' })
    expect(within(sidebar).getByText('工作台')).toBeInTheDocument()
    expect(within(sidebar).getByText('算力调度')).toBeInTheDocument()
    expect(within(sidebar).getByText('观测分析')).toBeInTheDocument()
    expect(within(sidebar).getByText('系统管理')).toBeInTheDocument()

    // Consolidated system settings without separate /account or /telegram entries
    expect(within(sidebar).queryByRole('link', { name: '账号管理' })).not.toBeInTheDocument()
    expect(within(sidebar).queryByRole('link', { name: 'Telegram' })).not.toBeInTheDocument()

    // Live indicators appear next to GPU 调度, 运行实例, and 系统设置
    expect(await within(sidebar).findByLabelText('调度任务运行中')).toBeInTheDocument()
    expect(await within(sidebar).findByLabelText('1 个运行中实例')).toHaveTextContent('1')
    expect(await within(sidebar).findByLabelText('Google 账号未连接或已过期')).toBeInTheDocument()

    // Collapsed mode hides group headings and preserves accessible title & aria-label
    act(() => {
      useUiStore.setState({ sidebarCollapsed: true })
    })
    expect(sidebar.className).toContain('w-[60px]')
    expect(within(sidebar).queryByText('工作台')).not.toBeInTheDocument()
    expect(within(sidebar).queryByText('算力调度')).not.toBeInTheDocument()
    expect(within(sidebar).queryByText('观测分析')).not.toBeInTheDocument()
    expect(within(sidebar).queryByText('系统管理')).not.toBeInTheDocument()

    const links = within(sidebar).getAllByRole('link')
    expect(links).toHaveLength(8)
    for (const link of links) {
      expect(link).toHaveAttribute('aria-label')
      expect(link).toHaveAttribute('title')
    }
  })

  it('redirects /account and /telegram to matching /settings tabs and opens /settings?tab=security without GPU policy fields', async () => {
    const first = renderAppAt('/account')
    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent('/settings?tab=account')
    })
    expect(await screen.findByRole('tab', { name: 'Google 账号' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(await screen.findByRole('button', { name: /Google OAuth 登录/ })).toBeInTheDocument()
    first.unmount()

    const second = renderAppAt('/telegram')
    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent('/settings?tab=telegram')
    })
    expect(await screen.findByRole('tab', { name: 'Telegram 通知' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(await screen.findByText('通知事件独立配置 (12 项)')).toBeInTheDocument()
    second.unmount()

    renderAppAt('/settings?tab=security')
    expect(await screen.findByText('安全与 Passkey 管理')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: '安全与 Passkey' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    // No GPU policy inputs rendered above Passkey management
    expect(screen.queryByLabelText('默认运行时长（分钟）')).not.toBeInTheDocument()
  })

  it('streamlines mobile TopHeader and MobileDrawer without duplicate triggers or repeated bottom-bar routes', async () => {
    const user = userEvent.setup()

    renderWithProviders(
      <>
        <TopHeader />
        <MobileBottomNav />
        <MobileDrawer />
      </>,
      '/',
    )

    // Duplicate mobile hamburger trigger is removed from TopHeader
    expect(screen.queryByRole('button', { name: '打开导航菜单' })).not.toBeInTheDocument()

    // Session menu exposes Passkey link, provider badge, and mobile theme toggle
    await user.click(screen.getByRole('button', { name: '管理端会话菜单' }))
    const sessionPopover = await screen.findByRole('dialog', { name: '管理端会话菜单' }).catch(() => null)
    const menuScope = sessionPopover ?? document.body
    expect(within(menuScope).getByRole('link', { name: /Passkey 与安全设置/ })).toHaveAttribute(
      'href',
      '/settings?tab=security',
    )
    expect(within(menuScope).getByRole('button', { name: /切换浅色主题/ })).toBeInTheDocument()
    expect((await screen.findAllByText('运行模式：模拟')).length).toBeGreaterThanOrEqual(2)

    // Open MobileDrawer via the sole bottom-bar 更多 trigger
    await user.click(screen.getByRole('button', { name: '更多' }))
    const drawer = await screen.findByRole('dialog', { name: 'Colab Pilot' })

    // Provider badge visible inside MobileDrawer
    expect(within(drawer).getByText('运行模式：模拟')).toBeInTheDocument()

    // Four pinned bottom-bar routes are NOT repeated in MobileDrawer
    expect(within(drawer).queryByRole('link', { name: '概览' })).not.toBeInTheDocument()
    expect(within(drawer).queryByRole('link', { name: 'GPU 调度' })).not.toBeInTheDocument()
    expect(within(drawer).queryByRole('link', { name: '运行实例' })).not.toBeInTheDocument()
    expect(within(drawer).queryByRole('link', { name: '应用部署' })).not.toBeInTheDocument()

    // Remaining secondary routes appear under their semantic group headings
    expect(within(drawer).getByText('算力调度')).toBeInTheDocument()
    expect(within(drawer).getByText('观测分析')).toBeInTheDocument()
    expect(within(drawer).getByText('系统管理')).toBeInTheDocument()
    expect(within(drawer).getByRole('link', { name: '部署模板' })).toBeInTheDocument()
    expect(within(drawer).getByRole('link', { name: '历史记录' })).toBeInTheDocument()
    expect(within(drawer).getByRole('link', { name: '数据分析' })).toBeInTheDocument()
    expect(within(drawer).getByRole('link', { name: '系统设置' })).toBeInTheDocument()
  })

  it('renders exactly one semantic <h1> via PageHeader on active authenticated routes', async () => {
    const routes: Array<[string, string]> = [
      ['/', '概览'],
      ['/scheduler', 'GPU 调度'],
      ['/sessions', '运行实例'],
      ['/deploy', '应用部署'],
      ['/templates', '部署模板'],
      ['/history', '历史记录'],
      ['/analytics', '数据分析'],
      ['/settings', '系统设置'],
    ]

    for (const [route, expectedHeading] of routes) {
      const view = renderAppAt(route)
      const heading = await screen.findByRole('heading', { level: 1, name: expectedHeading })
      expect(heading).toBeInTheDocument()
      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
      view.unmount()
    }
  })
})
