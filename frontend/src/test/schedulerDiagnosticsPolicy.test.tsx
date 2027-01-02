import { keepPreviousData, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/endpoints'
import { gpusQueryOptions } from '@/hooks/useScheduler'
import {
  formatAdvancedPolicySummary,
  gbToMib,
  mibToGb,
  minutesToSeconds,
  secondsToMinutes,
} from '@/components/scheduler/schedulerUnits'
import { SchedulerPage } from '@/pages/SchedulerPage'
import { DEFAULT_SCHEDULER_DRAFT, useDraftStore } from '@/stores/draftStore'
import type { Account, AttemptRecord, Page, Task } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task_finished_42',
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
    attempts: 2,
    current_gpu: 'L4',
    session_id: 'sess_pilot_01',
    error: null,
    finished_at: '2026-01-01T00:04:12Z',
    ...overrides,
  }
}

function makeAttempt(index: number): AttemptRecord {
  return {
    id: `att_diag_${index}`,
    task_id: 'task_finished_42',
    number: index,
    gpu: index === 1 ? 'L4' : 'A100',
    status: index === 1 ? 'failed' : 'succeeded',
    error: index === 1 ? 'capacity_exhausted' : null,
    allocated_gpu: index === 1 ? null : 'A100',
    vram_mib: index === 1 ? null : 81920,
    observed_count: null,
    next_attempt_at: null,
    started_at: '2026-01-01T00:00:00Z',
    finished_at: '2026-01-01T00:02:00Z',
  }
}

function renderScheduler(initialEntries: string[] = ['/scheduler']) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries}>
        <SchedulerPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('Scheduler unit conversions', () => {
  it('converts GB <-> MiB accurately using 1024 MiB per GB', () => {
    expect(gbToMib(0)).toBe(0)
    expect(gbToMib(-4)).toBe(0)
    expect(gbToMib(Number.NaN)).toBe(0)
    expect(gbToMib(16)).toBe(16384)
    expect(gbToMib(40)).toBe(40960)
    expect(gbToMib(80)).toBe(81920)

    expect(mibToGb(0)).toBe(0)
    expect(mibToGb(-1024)).toBe(0)
    expect(mibToGb(16384)).toBe(16)
    expect(mibToGb(40960)).toBe(40)
    expect(mibToGb(81920)).toBe(80)
    expect(mibToGb(80000)).toBe(78)
  })

  it('converts minutes <-> seconds accurately with 1-minute / 60-second floor', () => {
    expect(minutesToSeconds(30)).toBe(1800)
    expect(minutesToSeconds(120)).toBe(7200)
    expect(minutesToSeconds(240)).toBe(14400)
    expect(minutesToSeconds(0)).toBe(60)
    expect(minutesToSeconds(-5)).toBe(60)

    expect(secondsToMinutes(1800)).toBe(30)
    expect(secondsToMinutes(7200)).toBe(120)
    expect(secondsToMinutes(14400)).toBe(240)
    expect(secondsToMinutes(30)).toBe(1)
  })

  it('formats advanced policy summary for default and custom values', () => {
    expect(formatAdvancedPolicySummary(DEFAULT_SCHEDULER_DRAFT.policy)).toBe(
      '默认退避 60s–180s · 全局显存不限',
    )
    expect(
      formatAdvancedPolicySummary({
        ...DEFAULT_SCHEDULER_DRAFT.policy,
        min_vram_mib: 24576,
        retry: {
          ...DEFAULT_SCHEDULER_DRAFT.policy.retry,
          initial_seconds: 30,
          cap_seconds: 300,
          multiplier: 1.5,
        },
      }),
    ).toBe('退避 30s–300s (×1.5) · 全局显存 ≥ 24 GB')
  })
})

describe('Scheduler finished diagnostics banner, drawer, and advanced policy disclosure', () => {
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

  it('renders a compact banner for a finished task without fetching logs/attempts until drawer opens', async () => {
    const user = userEvent.setup()
    const finishedTask = makeTask({
      id: 'task_done_99',
      status: 'timed_out',
      error: 'quota_exceeded',
    })

    vi.spyOn(api, 'getTasks').mockResolvedValue({ items: [finishedTask], total: 1 })
    const logsSpy = vi.spyOn(api, 'getTaskLogs').mockResolvedValue({
      items: [
        {
          id: 'log_1',
          resource_id: 'task_done_99',
          at: '2026-01-01T00:01:00Z',
          level: 'warning',
          message: 'No L4 capacity available, retrying',
          gpu: 'L4',
          code: 'capacity_exhausted',
        },
      ],
      total: 1,
    })
    const attemptsSpy = vi.spyOn(api, 'getTaskAttempts').mockResolvedValue({
      items: [makeAttempt(1), makeAttempt(2)],
      total: 2,
    })

    renderScheduler()

    const banner = await screen.findByRole('region', { name: '最近一次调度任务摘要' })
    expect(within(banner).getByText('task_done_99')).toBeInTheDocument()
    expect(within(banner).getByText('等待超时')).toBeInTheDocument()
    expect(within(banner).getByText(/L4 → A100/)).toBeInTheDocument()
    expect(within(banner).getByText(/耗时 4m 12s/)).toBeInTheDocument()

    // Full inline monitor KPIs and attempts table are NOT mounted when idle
    expect(screen.queryByText('当前申请型号')).not.toBeInTheDocument()
    expect(screen.queryByText(/各次尝试记录/)).not.toBeInTheDocument()

    // Background polling / fetching for logs & attempts is disabled while drawer is closed
    expect(logsSpy).not.toHaveBeenCalled()
    expect(attemptsSpy).not.toHaveBeenCalled()

    // Clicking the banner action opens the Radix Dialog slide-over drawer and fetches diagnostics
    await user.click(within(banner).getByRole('button', { name: '查看日志与尝试记录' }))

    const dialog = await screen.findByRole('dialog', { name: '调度任务诊断详情' })
    expect(within(dialog).getByText('task_done_99')).toBeInTheDocument()
    expect(within(dialog).getByText('当前申请型号')).toBeInTheDocument()
    expect(within(dialog).getByText('已等待时间')).toBeInTheDocument()
    expect(within(dialog).getByText('尝试次数')).toBeInTheDocument()
    expect(within(dialog).getByText('下次重试倒计时')).toBeInTheDocument()
    expect(within(dialog).getByText('账号配额已用尽')).toBeInTheDocument()
    expect(within(dialog).queryByText('quota_exceeded')).not.toBeInTheDocument()

    await waitFor(() => {
      expect(logsSpy).toHaveBeenCalledWith('task_done_99', 100)
      expect(attemptsSpy).toHaveBeenCalledWith('task_done_99', 10, 0)
    })

    expect(await within(dialog).findByText('No L4 capacity available, retrying')).toBeInTheDocument()
    expect(within(dialog).getByText('各次尝试记录（共 2 次）')).toBeInTheDocument()

    // Escape closes the drawer cleanly
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })

  it('renders the full inline ActiveTaskPanel with pause/cancel controls when a task is in flight', async () => {
    const inFlightTask = makeTask({
      id: 'task_live_77',
      status: 'waiting',
      finished_at: null,
      next_attempt_at: new Date(Date.now() + 45_000).toISOString(),
    })

    vi.spyOn(api, 'getTasks').mockResolvedValue({ items: [inFlightTask], total: 1 })

    renderScheduler()

    expect(await screen.findByText('当前调度任务')).toBeInTheDocument()
    expect(screen.getByText('task_live_77')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /暂停/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /取消/ })).toBeInTheDocument()
    expect(screen.getByText('当前申请型号')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '最近一次调度任务摘要' })).not.toBeInTheDocument()
  })

  it('keeps advanced policy collapsed by default, converts GB/minutes accurately on submit, and restores last submitted values', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'getTasks').mockResolvedValue({ items: [], total: 0 })
    const preflightSpy = vi.spyOn(api, 'preflightScheduler')
    const createSpy = vi.spyOn(api, 'createTask')

    renderScheduler()

    // 4 top-level policy fields are visible
    expect(await screen.findByLabelText('使用账号')).toBeInTheDocument()
    const maxWaitInput = screen.getByLabelText('最大等待时间 (分钟)')
    expect(maxWaitInput).toHaveValue(120)
    expect(screen.getByLabelText('最高费率 (CU/h)')).toBeInTheDocument()
    expect(screen.getByLabelText('申请成功后自动部署模板')).toBeInTheDocument()

    // Advanced fields are hidden behind collapsed disclosure by default
    const disclosureBtn = screen.getByRole('button', { name: /高级策略/ })
    expect(disclosureBtn).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByLabelText('全局最低显存 (GB)')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('初始重试间隔 (秒)')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('最大退避上限 (秒)')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('退避倍率')).not.toBeInTheDocument()

    // Priority queue shows GB inputs and precedence helper note
    expect(
      screen.getByText(/单卡最低显存高于全局设置时，以单卡要求为准/),
    ).toBeInTheDocument()
    const g4VramInput = await screen.findByLabelText('G4 最低显存 (GB)')
    await user.type(g4VramInput, '22')

    // Use wait preset chip (30 分钟 -> 1800s) then edit manually to 90 minutes (5400s)
    await user.click(screen.getByRole('button', { name: '30 分钟' }))
    expect(maxWaitInput).toHaveValue(30)
    await user.clear(maxWaitInput)
    await user.type(maxWaitInput, '90')
    expect(maxWaitInput).toHaveValue(90)

    // Expand advanced policy and set global min VRAM to 16 GB (16384 MiB) + custom retry
    await user.click(disclosureBtn)
    expect(disclosureBtn).toHaveAttribute('aria-expanded', 'true')

    const globalVramInput = screen.getByLabelText('全局最低显存 (GB)')
    const retryInitInput = screen.getByLabelText('初始重试间隔 (秒)')
    await user.type(globalVramInput, '16')
    await user.clear(retryInitInput)
    await user.type(retryInitInput, '45')

    // Preflight submits exact converted max_wait_seconds & min_vram_mib values
    const policyPanel = screen.getByTestId('scheduler-policy-panel')
    await user.click(within(policyPanel).getByRole('button', { name: /预检调度/ }))
    await waitFor(() => {
      expect(preflightSpy).toHaveBeenCalledTimes(1)
    })
    const preflightBody = preflightSpy.mock.calls[0][0]
    expect(preflightBody.policy?.max_wait_seconds).toBe(5400)
    expect(preflightBody.policy?.min_vram_mib).toBe(16384)
    expect(preflightBody.policy?.retry.initial_seconds).toBe(45)
    expect(preflightBody.policy?.priority.find((c) => c.gpu === 'G4')?.min_vram_mib).toBe(22528)

    // Submit task -> records lastSubmittedScheduler
    await user.click(within(policyPanel).getByRole('button', { name: /开始自动调度申请 GPU/ }))
    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledTimes(1)
    })
    expect(createSpy.mock.calls[0][0].policy?.max_wait_seconds).toBe(5400)
    expect(createSpy.mock.calls[0][0].policy?.min_vram_mib).toBe(16384)

    // Modify fields away from submitted values, then click "恢复上次"
    await user.click(screen.getByRole('button', { name: '4 小时' }))
    expect(maxWaitInput).toHaveValue(240)
    await user.clear(globalVramInput)
    expect(globalVramInput).toHaveValue(null)

    const restoreBtn = await screen.findByRole('button', { name: /恢复上次/ })
    await user.click(restoreBtn)

    expect(maxWaitInput).toHaveValue(90)
    expect(globalVramInput).toHaveValue(16)
    expect(retryInitInput).toHaveValue(45)
  })
})

describe('Scheduler cold load GPU fetch stability and Daily tab query gating', () => {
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

  it('fetches GET /api/v1/gpus once on cold /scheduler load without a second skeleton flash after accounts resolve', async () => {
    let resolveAccounts!: (page: Page<Account>) => void
    const accountsPromise = new Promise<Page<Account>>((resolve) => {
      resolveAccounts = resolve
    })
    vi.spyOn(api, 'getAccounts').mockReturnValueOnce(accountsPromise)

    const { container } = renderScheduler(['/scheduler'])

    // Initial mount shows workspace once /gpus resolves (while /accounts is still pending)
    await screen.findByTestId('immediate-task-workspace')
    expect(fetchHandle.requests.filter((r) => r.path === '/gpus')).toHaveLength(1)

    let skeletonReappeared = false
    const observer = new MutationObserver(() => {
      if (container.querySelector('[aria-label="正在加载页面内容"]')) {
        skeletonReappeared = true
      }
    })
    observer.observe(container, { childList: true, subtree: true })

    try {
      await act(async () => {
        resolveAccounts({
          items: [
            {
              id: 'acc_primary',
              email: 'operator@example.com',
              status: 'connected',
              balance_cu: 245.5,
              rate: {
                source: 'estimated',
                cu_per_hour: 1.17,
                observed_at: '2026-01-01T00:00:00Z',
              },
              assignment_count: 1,
              sampled_at: '2026-01-01T00:00:00Z',
            },
          ],
          total: 1,
        })
        await Promise.resolve()
      })

      await waitFor(() => {
        expect(screen.getByLabelText('使用账号')).toHaveValue('acc_primary')
      })

      const gpuRequests = fetchHandle.requests.filter((r) => r.path === '/gpus')
      expect(gpuRequests).toHaveLength(1)
      expect(gpuRequests[0].searchParams.get('account_id')).toBeNull()
      expect(skeletonReappeared).toBe(false)
      expect(screen.getByTestId('immediate-task-workspace')).toBeInTheDocument()
    } finally {
      observer.disconnect()
    }
  })

  it('skips Immediate-tab queries on cold /scheduler?tab=daily load (4 requests instead of 8)', async () => {
    renderScheduler(['/scheduler?tab=daily'])

    expect(await screen.findByText('每日定时调度窗口')).toBeInTheDocument()

    const paths = fetchHandle.requests.map((r) => r.path)
    expect(paths).not.toContain('/accounts')
    expect(paths).not.toContain('/gpus')
    expect(paths).not.toContain('/analytics')
    expect(paths).not.toContain('/scheduler/tasks')
    expect(fetchHandle.requests).toHaveLength(4)
  })

  it('fires Immediate-tab queries once when switching from Daily tab to Immediate tab', async () => {
    const user = userEvent.setup()
    renderScheduler(['/scheduler?tab=daily'])

    expect(await screen.findByText('每日定时调度窗口')).toBeInTheDocument()
    expect(fetchHandle.requests.map((r) => r.path)).not.toContain('/gpus')

    await user.click(screen.getByRole('tab', { name: '立即申请任务' }))

    expect(await screen.findByTestId('immediate-task-workspace')).toBeInTheDocument()
    expect(screen.getByTestId('scheduler-policy-panel')).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.getByLabelText('使用账号')).toHaveValue('acc_primary')
    })

    expect(fetchHandle.requests.filter((r) => r.path === '/accounts')).toHaveLength(1)
    expect(fetchHandle.requests.filter((r) => r.path === '/gpus')).toHaveLength(1)
    expect(fetchHandle.requests.filter((r) => r.path === '/analytics')).toHaveLength(1)
    expect(fetchHandle.requests.filter((r) => r.path === '/scheduler/tasks')).toHaveLength(1)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('configures gpusQueryOptions with keepPreviousData placeholderData', () => {
    expect(gpusQueryOptions().placeholderData).toBe(keepPreviousData)
    expect(gpusQueryOptions('acc_primary').placeholderData).toBe(keepPreviousData)
  })
})
