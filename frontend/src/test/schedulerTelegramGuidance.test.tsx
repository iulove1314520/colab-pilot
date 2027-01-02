import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/endpoints'
import { FinishedTaskBanner } from '@/components/scheduler/FinishedTaskBanner'
import { SchedulerPage } from '@/pages/SchedulerPage'
import { TelegramPage } from '@/pages/TelegramPage'
import { DEFAULT_SCHEDULER_DRAFT, useDraftStore } from '@/stores/draftStore'
import type { Account, Session, Task, Telegram } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task_alloc_01',
    account_id: 'acc_primary',
    policy: {
      priority: [
        { gpu: 'L4', min_vram_mib: 0 },
        { gpu: 'A100', min_vram_mib: 81920 },
      ],
      min_vram_mib: 0,
      max_cu_per_hour: null,
      max_wait_seconds: 7200,
      retry: {
        initial_seconds: 60,
        cap_seconds: 180,
        multiplier: 2,
        jitter_fraction: 0.2,
      },
    },
    template_id: null,
    status: 'succeeded',
    created_at: '2026-01-01T00:00:00Z',
    deadline: '2026-01-01T02:00:00Z',
    next_attempt_at: null,
    attempts: 1,
    current_gpu: 'L4',
    session_id: 'sess_unclaimed_01',
    error: null,
    finished_at: '2026-01-01T00:00:12Z',
    ...overrides,
  }
}

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    id: 'sess_unclaimed_01',
    account_id: 'acc_primary',
    task_id: 'task_alloc_01',
    ownership: 'pilot',
    status: 'unclaimed',
    gpu: 'L4',
    region: 'us-central1',
    metrics: {
      source: 'mock',
      sampled_at: null,
      gpu_name: 'NVIDIA L4',
      vram_total_mib: 24576,
      vram_used_mib: 0,
      gpu_percent: 0,
      cpu_percent: 0,
      memory_percent: 0,
      disk_percent: 0,
    },
    rate: { source: 'estimated', cu_per_hour: 4.82, observed_at: null },
    estimated_cu: 0,
    started_at: '2026-01-01T00:00:12Z',
    uptime_seconds: 0,
    claim_by: new Date(Date.now() + 14 * 60 * 1000 + 52 * 1000).toISOString(),
    stop_at: new Date(Date.now() + 120 * 60 * 1000).toISOString(),
    ended_at: null,
    watchdog: 'armed',
    access: 'private_tunnel',
    ...overrides,
  }
}

function makeAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: 'acc_expired_01',
    email: 'expired@example.com',
    status: 'expired',
    balance_cu: 120,
    rate: { source: 'estimated', cu_per_hour: 4.82, observed_at: null },
    assignment_count: 0,
    sampled_at: null,
    ...overrides,
  }
}

function renderWithProviders(ui: React.ReactElement, route = '/scheduler') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('Contextual inline guidance across Scheduler and Telegram surfaces', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
    useDraftStore.setState({
      schedulerDraft: DEFAULT_SCHEDULER_DRAFT,
      policySource: 'system',
      lastSubmittedScheduler: null,
    })
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('shows inline warning banner, /account CTA, and disabled-reason helper when zero accounts are connected', async () => {
    vi.spyOn(api, 'getAccounts').mockResolvedValue({ items: [], total: 0 })
    vi.spyOn(api, 'getTasks').mockResolvedValue({ items: [], total: 0 })

    renderWithProviders(<SchedulerPage />)

    const panel = await screen.findByTestId('scheduler-policy-panel')
    expect(within(panel).getByText(/暂无已连接 Google 账号/)).toBeInTheDocument()

    const connectLink = within(panel).getByRole('link', { name: '前往连接 Google 账号' })
    expect(connectLink).toHaveAttribute('href', '/account')

    // Disabled-reason helper text near preflight/start buttons
    expect(
      within(panel).getByText(/请先连接并选择可用的 Google 账号后，再执行预检或开始调度/),
    ).toBeInTheDocument()
    expect(within(panel).getByRole('button', { name: /预检调度/ })).toBeDisabled()
    expect(within(panel).getByRole('button', { name: /开始自动调度申请 GPU/ })).toBeDisabled()

    // PR #130 PolicySourceStatusStrip remains intact
    expect(within(panel).getByTestId('scheduler-policy-source-strip')).toBeInTheDocument()
  })

  it('shows inline re-authorization prompt linking to /account when the selected account is expired or unavailable', async () => {
    vi.spyOn(api, 'getAccounts').mockResolvedValue({
      items: [makeAccount({ status: 'expired' })],
      total: 1,
    })
    vi.spyOn(api, 'getTasks').mockResolvedValue({ items: [], total: 0 })

    const { unmount } = renderWithProviders(<SchedulerPage />)

    const panel = await screen.findByTestId('scheduler-policy-panel')
    expect(within(panel).getByText(/当前账号授权已失效，请重新授权后再发起调度/)).toBeInTheDocument()
    const reauthLink = within(panel).getByRole('link', { name: '前往重新授权' })
    expect(reauthLink).toHaveAttribute('href', '/account')
    unmount()

    vi.spyOn(api, 'getAccounts').mockResolvedValue({
      items: [makeAccount({ id: 'acc_unavail_01', status: 'unavailable' })],
      total: 1,
    })

    renderWithProviders(<SchedulerPage />)
    const panel2 = await screen.findByTestId('scheduler-policy-panel')
    expect(
      within(panel2).getByText(/当前账号状态暂不可用，请检查账号状态或重新授权/),
    ).toBeInTheDocument()
    expect(within(panel2).getByRole('link', { name: '前往重新授权' })).toHaveAttribute(
      'href',
      '/account',
    )
  })

  it('renders live auto-reclaim countdown and /sessions + /deploy CTAs on FinishedTaskBanner after GPU allocation', async () => {
    const allocatedTask = makeTask({
      id: 'task_alloc_live',
      status: 'succeeded',
      session_id: 'sess_unclaimed_01',
    })
    const unclaimedSession = makeSession({
      id: 'sess_unclaimed_01',
      status: 'unclaimed',
      claim_by: new Date(Date.now() + 14 * 60 * 1000 + 40 * 1000).toISOString(),
    })

    vi.spyOn(api, 'getTasks').mockResolvedValue({ items: [allocatedTask], total: 1 })
    vi.spyOn(api, 'getSessions').mockResolvedValue({ items: [unclaimedSession], total: 1 })

    renderWithProviders(<SchedulerPage />)

    const banner = await screen.findByRole('region', { name: '最近一次调度任务摘要' })
    expect(within(banner).getByText('已分配')).toBeInTheDocument()

    const reclaimTag = await within(banner).findByTestId('finished-task-reclaim-tag')
    expect(reclaimTag).toHaveTextContent(/\d{2}:\d{2}\s*后未接管自动回收/)

    const sessionsLink = within(banner).getByRole('link', { name: '前往会话接管' })
    expect(sessionsLink).toHaveAttribute('href', '/sessions')

    const deployLink = within(banner).getByRole('link', { name: '去部署应用' })
    expect(deployLink).toHaveAttribute('href', '/deploy')

    // Existing diagnostics & dismiss actions stay intact
    expect(within(banner).getByRole('button', { name: '查看日志与尝试记录' })).toBeInTheDocument()
    expect(within(banner).getByRole('button', { name: '关闭最近任务横幅' })).toBeInTheDocument()
  })

  it('falls back to configured claim window text when allocated session has not loaded yet', () => {
    renderWithProviders(
      <FinishedTaskBanner
        task={makeTask({ status: 'succeeded' })}
        allocatedSession={null}
        claimMinutes={20}
        onOpenDiagnostics={() => {}}
        onDismiss={() => {}}
      />,
    )

    const banner = screen.getByRole('region', { name: '最近一次调度任务摘要' })
    expect(within(banner).getByTestId('finished-task-reclaim-tag')).toHaveTextContent(
      '未接管将在 20 分钟后自动回收',
    )
    expect(within(banner).getByRole('link', { name: '前往会话接管' })).toHaveAttribute(
      'href',
      '/sessions',
    )
    expect(within(banner).getByRole('link', { name: '去部署应用' })).toHaveAttribute(
      'href',
      '/deploy',
    )
  })

  it('omits /sessions, /deploy, and reclaim countdown for failed and cancelled finished tasks', () => {
    for (const status of ['failed', 'cancelled'] as const) {
      const { unmount } = renderWithProviders(
        <FinishedTaskBanner
          task={makeTask({ id: `task_${status}`, status, session_id: null })}
          onOpenDiagnostics={() => {}}
          onDismiss={() => {}}
        />,
      )

      const banner = screen.getByRole('region', { name: '最近一次调度任务摘要' })
      expect(within(banner).queryByRole('link', { name: '前往会话接管' })).not.toBeInTheDocument()
      expect(within(banner).queryByRole('link', { name: '去部署应用' })).not.toBeInTheDocument()
      expect(within(banner).queryByTestId('finished-task-reclaim-tag')).not.toBeInTheDocument()
      expect(
        within(banner).getByRole('button', { name: '查看日志与尝试记录' }),
      ).toBeInTheDocument()
      unmount()
    }
  })

  it('displays structured 3-step server setup checklist on TelegramPage when unconfigured without adding secret inputs', async () => {
    const unconfiguredTelegram: Telegram = {
      configured: false,
      enabled: false,
      connected: false,
      events: {},
    }
    vi.spyOn(api, 'getTelegram').mockResolvedValue(unconfiguredTelegram)

    renderWithProviders(<TelegramPage />, '/telegram')

    const checklist = await screen.findByTestId('telegram-setup-checklist')
    expect(within(checklist).getByText('服务端尚未配置 Telegram 凭据')).toBeInTheDocument()
    expect(within(checklist).getByText('PILOT_BOT_TOKEN')).toBeInTheDocument()
    expect(within(checklist).getByText('PILOT_BOT_TOKEN_FILE')).toBeInTheDocument()
    expect(within(checklist).getByText('PILOT_TELEGRAM_USER_ID')).toBeInTheDocument()
    expect(within(checklist).getByText('PILOT_TIMEZONE')).toBeInTheDocument()
    expect(within(checklist).getByText(/重启后端服务/)).toBeInTheDocument()

    // Never add frontend text/password inputs for secrets
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()

    // Controls remain disabled until configured
    expect(screen.getByRole('button', { name: /发送测试消息/ })).toBeDisabled()
    expect(screen.getByRole('switch', { name: '启用 Telegram 通知主开关' })).toBeDisabled()
  })

  it('hides the setup checklist on TelegramPage once server credentials are configured', async () => {
    const configuredTelegram: Telegram = {
      configured: true,
      enabled: true,
      connected: true,
      events: {},
    }
    vi.spyOn(api, 'getTelegram').mockResolvedValue(configuredTelegram)

    renderWithProviders(<TelegramPage />, '/telegram')

    expect(await screen.findByText('Bot 已连接')).toBeInTheDocument()
    expect(screen.queryByTestId('telegram-setup-checklist')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /发送测试消息/ })).toBeEnabled()
  })
})
