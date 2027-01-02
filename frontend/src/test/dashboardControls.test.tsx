import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, queryKeys } from '@/api/endpoints'
import { TopHeader } from '@/components/layout/TopHeader'
import { DashboardPage } from '@/pages/DashboardPage'
import type { Account, Dashboard, Session, Task } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
}

function renderDashboard(queryClient = createTestQueryClient()) {
  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/account" element={<div>account-page</div>} />
            <Route path="/scheduler" element={<div>scheduler-page</div>} />
            <Route path="/deploy" element={<div>deploy-page</div>} />
            <Route path="/sessions" element={<div>sessions-page</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  }
}

function buildSession(overrides: Partial<Session> = {}): Session {
  const now = Date.now()
  return {
    id: 'sess_pilot_01',
    account_id: 'acc_primary',
    task_id: 'task_01',
    ownership: 'pilot',
    status: 'active',
    gpu: 'L4',
    region: 'us-central1',
    watchdog: 'armed',
    access: 'private_tunnel',
    started_at: new Date(now - 600_000).toISOString(),
    ended_at: null,
    claim_by: null,
    stop_at: new Date(now + 45 * 60_000).toISOString(),
    uptime_seconds: 600,
    rate: {
      source: 'measured',
      cu_per_hour: 1.96,
      observed_at: new Date(now).toISOString(),
    },
    estimated_cu: 0.33,
    metrics: {
      source: 'mock',
      sampled_at: new Date(now).toISOString(),
      gpu_name: 'NVIDIA L4',
      gpu_percent: 72,
      vram_used_mib: 17408,
      vram_total_mib: 23040,
      cpu_percent: 25,
      memory_percent: 40,
      disk_percent: 30,
    },
    ...overrides,
  }
}

function buildTask(overrides: Partial<Task> = {}): Task {
  const now = Date.now()
  return {
    id: 'task_live_01',
    account_id: 'acc_primary',
    template_id: null,
    status: 'waiting',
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
    current_gpu: 'L4',
    attempts: 2,
    next_attempt_at: new Date(now + 60_000).toISOString(),
    deadline: new Date(now + 3600_000).toISOString(),
    error: null,
    session_id: null,
    created_at: new Date(now - 120_000).toISOString(),
    finished_at: null,
    ...overrides,
  }
}

describe('Dashboard context-aware hero, inline GPU lifecycle actions, and mobile header account link', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('replaces quick actions with onboarding hero and /account links when account is null', async () => {
    const realGetDashboard = api.getDashboard.bind(api)
    vi.spyOn(api, 'getDashboard').mockImplementation(async () => {
      const base = await realGetDashboard()
      return { ...base, account: null, session: null, task: null }
    })
    vi.spyOn(api, 'getSessions').mockResolvedValue({ items: [], total: 0 })

    renderDashboard()

    expect(await screen.findByText('连接 Google 账号以开始调度 Colab GPU')).toBeInTheDocument()

    // Hero, Remaining CU card, and empty GPU panel all link to /account
    const accountLinks = screen.getAllByRole('link', { name: /连接 Google 账号/ })
    expect(accountLinks.length).toBe(3)
    for (const link of accountLinks) {
      expect(link).toHaveAttribute('href', '/account')
    }

    // No dead-end /scheduler or /deploy buttons/links
    expect(screen.queryByRole('link', { name: /快速申请 GPU|立即申请/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /快速部署应用/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /快速部署应用/ })).not.toBeInTheDocument()
  })

  it('disables /deploy with a tooltip when connected but no active pilot session exists', async () => {
    const realGetDashboard = api.getDashboard.bind(api)
    vi.spyOn(api, 'getDashboard').mockImplementation(async () => {
      const base = await realGetDashboard()
      return { ...base, session: null, task: null }
    })
    vi.spyOn(api, 'getSessions').mockResolvedValue({ items: [], total: 0 })

    renderDashboard()

    const scheduleLink = await screen.findByRole('link', { name: /快速申请 GPU/ })
    expect(scheduleLink).toHaveAttribute('href', '/scheduler')

    const deployBtn = screen.getByRole('button', { name: /快速部署应用/ })
    expect(deployBtn).toBeDisabled()
    expect(deployBtn).toHaveAttribute('title', expect.stringContaining('托管 GPU'))
  })

  it('renders inline Pause/Resume and Cancel task controls with toast feedback and cache invalidation', async () => {
    const user = userEvent.setup()
    const realGetDashboard = api.getDashboard.bind(api)
    let currentTask: Task = buildTask({ status: 'waiting' })

    vi.spyOn(api, 'getDashboard').mockImplementation(async () => {
      const base = await realGetDashboard()
      return { ...base, task: currentTask }
    })

    const pauseSpy = vi.spyOn(api, 'pauseTask').mockImplementation(async () => {
      currentTask = { ...currentTask, status: 'paused' }
      return currentTask
    })
    const resumeSpy = vi.spyOn(api, 'resumeTask').mockImplementation(async () => {
      currentTask = { ...currentTask, status: 'waiting' }
      return currentTask
    })
    const cancelSpy = vi.spyOn(api, 'cancelTask').mockImplementation(async () => {
      currentTask = { ...currentTask, status: 'cancelled' }
      return currentTask
    })
    const toastInfoSpy = vi.spyOn(toast, 'info').mockImplementation(() => '')
    const toastSuccessSpy = vi.spyOn(toast, 'success').mockImplementation(() => '')

    const queryClient = createTestQueryClient()
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

    renderDashboard(queryClient)

    // Waiting state -> Pause + Cancel
    const pauseBtn = await screen.findByRole('button', { name: '暂停' })
    await user.click(pauseBtn)

    await waitFor(() => {
      expect(pauseSpy).toHaveBeenCalledWith('task_live_01')
      expect(toastInfoSpy).toHaveBeenCalledWith('已暂停调度任务')
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: queryKeys.dashboard })
    })

    // Paused state -> Resume + Cancel
    const resumeBtn = await screen.findByRole('button', { name: '恢复' })
    await user.click(resumeBtn)

    await waitFor(() => {
      expect(resumeSpy).toHaveBeenCalledWith('task_live_01')
      expect(toastSuccessSpy).toHaveBeenCalledWith('已恢复调度任务')
    })

    // Cancel task requires ConfirmDialog confirmation
    const cancelBtn = await screen.findByRole('button', { name: '取消' })
    await user.click(cancelBtn)
    expect(cancelSpy).not.toHaveBeenCalled()

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('取消当前 GPU 调度任务')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: '确认取消' }))

    await waitFor(() => {
      expect(cancelSpy).toHaveBeenCalledWith('task_live_01')
      expect(toastInfoSpy).toHaveBeenCalledWith('已取消调度任务')
    })
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })

  it('keeps dashboard cancel ConfirmDialog open and shows error toast when cancelTask fails', async () => {
    const user = userEvent.setup()
    const realGetDashboard = api.getDashboard.bind(api)
    const waitingTask = buildTask({ status: 'waiting' })

    vi.spyOn(api, 'getDashboard').mockImplementation(async () => {
      const base = await realGetDashboard()
      return { ...base, task: waitingTask }
    })
    vi.spyOn(api, 'cancelTask').mockRejectedValueOnce(new Error('Cancel conflict 409'))
    const toastErrorSpy = vi.spyOn(toast, 'error').mockImplementation(() => '')

    renderDashboard()

    const cancelBtn = await screen.findByRole('button', { name: '取消' })
    await user.click(cancelBtn)

    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: '确认取消' }))

    await waitFor(() => {
      expect(toastErrorSpy).toHaveBeenCalledWith('Cancel conflict 409')
    })
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: '确认取消' })).toBeInTheDocument()
  })

  it('renders disabled pause and cancel controls with pulsing badge when task is reconciling', async () => {
    const realGetDashboard = api.getDashboard.bind(api)
    const reconcilingTask = buildTask({ status: 'reconciling' })

    vi.spyOn(api, 'getDashboard').mockImplementation(async () => {
      const base = await realGetDashboard()
      return { ...base, task: reconcilingTask }
    })

    renderDashboard()

    const pauseBtn = await screen.findByRole('button', { name: '暂停' })
    const cancelBtn = screen.getByRole('button', { name: '取消' })
    expect(pauseBtn).toBeDisabled()
    expect(cancelBtn).toBeDisabled()

    const badge = screen.getByText('状态对账中')
    const dot = badge.querySelector('span[aria-hidden="true"]')
    expect(dot).not.toBeNull()
    expect(dot?.className).toContain('animate-pulse')
  })

  it('supports inline Claim, Extend 60m, and Stop (+ ConfirmDialog) for pilot sessions and invalidates dashboard & sessions', async () => {
    const user = userEvent.setup()
    const realGetDashboard = api.getDashboard.bind(api)
    let currentSession: Session = buildSession({
      status: 'unclaimed',
      claim_by: new Date(Date.now() + 5 * 60_000).toISOString(),
    })

    vi.spyOn(api, 'getDashboard').mockImplementation(async () => {
      const base = await realGetDashboard()
      return { ...base, session: currentSession }
    })
    vi.spyOn(api, 'getSessions').mockImplementation(async () => ({
      items: [currentSession],
      total: 1,
    }))

    const claimSpy = vi.spyOn(api, 'claimSession').mockImplementation(async () => {
      currentSession = { ...currentSession, status: 'active', claim_by: null }
      return currentSession
    })
    const extendSpy = vi.spyOn(api, 'extendSession').mockImplementation(async () => {
      currentSession = {
        ...currentSession,
        stop_at: new Date(Date.now() + 105 * 60_000).toISOString(),
      }
      return currentSession
    })
    const stopSpy = vi.spyOn(api, 'stopSession').mockImplementation(async () => {
      currentSession = { ...currentSession, status: 'releasing' }
      return currentSession
    })

    const queryClient = createTestQueryClient()
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

    renderDashboard(queryClient)

    // Unclaimed session shows claim_by countdown and Claim button
    expect(await screen.findByText(/接管截止/)).toBeInTheDocument()
    const claimBtn = screen.getByRole('button', { name: /确认接管/ })
    await user.click(claimBtn)

    await waitFor(() => {
      expect(claimSpy).toHaveBeenCalledWith('sess_pilot_01')
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: queryKeys.dashboard })
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: queryKeys.sessions })
    })

    // After claiming, status becomes active and shows stop_at countdown + Extend 60m + Stop
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /确认接管/ })).not.toBeInTheDocument()
      expect(screen.getByText(/自动停止/)).toBeInTheDocument()
    })

    const extendTrigger = screen.getByRole('button', { name: /延长时长/ })
    await user.click(extendTrigger)
    const extendBtn = await screen.findByRole('button', { name: /延长 60m/ })
    await user.click(extendBtn)

    await waitFor(() => {
      expect(extendSpy).toHaveBeenCalledWith('sess_pilot_01', { minutes: 60 })
    })

    // Clicking Stop opens ConfirmDialog before calling api.stopSession
    const stopBtn = screen.getByRole('button', { name: /停止实例/ })
    await user.click(stopBtn)
    expect(stopSpy).not.toHaveBeenCalled()

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/临时数据可能永久丢失/)).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: '确认停止实例' }))

    await waitFor(() => {
      expect(stopSpy).toHaveBeenCalledWith('sess_pilot_01')
    })
  })

  it('renders read-only lock badge and zero mutation buttons for external sessions', async () => {
    const realGetDashboard = api.getDashboard.bind(api)
    const externalSession = buildSession({
      id: 'sess_ext_02',
      ownership: 'external',
      status: 'active',
    })

    vi.spyOn(api, 'getDashboard').mockImplementation(async (): Promise<Dashboard> => {
      const base = await realGetDashboard()
      return { ...base, session: externalSession }
    })
    vi.spyOn(api, 'getSessions').mockResolvedValue({ items: [externalSession], total: 1 })

    renderDashboard()

    expect(await screen.findByText('只读（外部实例）')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /确认接管/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /延长时长/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /延长 60m/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /停止实例/ })).not.toBeInTheDocument()
  })

  it('keeps TopHeader /account link visible on mobile with accessible OAuth status label', async () => {
    const user = userEvent.setup()
    const queryClient = createTestQueryClient()

    // Disconnected state
    const disconnectedAccount: Account = {
      id: 'acc_01',
      email: 'user@example.com',
      status: 'expired',
      balance_cu: null,
      rate: { source: 'unavailable', cu_per_hour: null, observed_at: null },
      assignment_count: 0,
      sampled_at: null,
    }
    vi.spyOn(api, 'getAccounts').mockResolvedValueOnce({
      items: [disconnectedAccount],
      total: 1,
    })

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<TopHeader />} />
            <Route path="/settings" element={<div>settings-account-target</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const accountLink = await screen.findByRole('link', { name: /未授权 Google 账号/ })
    expect(accountLink).toHaveAttribute('href', '/settings?tab=account')
    // Must NOT be hidden on mobile viewports
    expect(accountLink.className).not.toMatch(/(^|\s)hidden(\s|$)/)
    expect(accountLink.className).toContain('flex')

    await user.click(accountLink)
    expect(await screen.findByText('settings-account-target')).toBeInTheDocument()
  })
})
