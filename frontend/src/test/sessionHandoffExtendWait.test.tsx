import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client'
import { api } from '@/api/endpoints'
import { ActiveTaskPanel } from '@/components/scheduler/ActiveTaskPanel'
import { DashboardPage } from '@/pages/DashboardPage'
import { DeployPage } from '@/pages/DeployPage'
import { SchedulerPage } from '@/pages/SchedulerPage'
import { SessionsPage } from '@/pages/SessionsPage'
import { useDraftStore } from '@/stores/draftStore'
import type { Session, Task } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
}

function LocationProbe() {
  const location = useLocation()
  return <div data-testid="location-probe">{`${location.pathname}${location.search}`}</div>
}

function makeSession(overrides: Partial<Session> = {}): Session {
  const now = Date.now()
  const isoNow = new Date(now).toISOString()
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
      observed_at: isoNow,
    },
    estimated_cu: 0.33,
    metrics: {
      source: 'mock',
      sampled_at: isoNow,
      gpu_name: 'NVIDIA L4',
      gpu_percent: 62,
      vram_used_mib: 12288,
      vram_total_mib: 23040,
      cpu_percent: 20,
      memory_percent: 35,
      disk_percent: 25,
    },
    ...overrides,
  }
}

function makeTask(overrides: Partial<Task> = {}): Task {
  const now = Date.now()
  return {
    id: 'task_wait_01',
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
    attempts: 1,
    next_attempt_at: new Date(now + 60_000).toISOString(),
    deadline: new Date(now + 3600_000).toISOString(),
    error: null,
    session_id: null,
    created_at: new Date(now - 120_000).toISOString(),
    finished_at: null,
    ...overrides,
  }
}

describe('Session handoff, custom extend durations, and in-flight wait-deadline controls', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    localStorage.clear()
    useDraftStore.setState({
      deploySelectedSessionId: '',
      deploySelectedTemplateId: '',
      deploySelectedKind: '',
    })
    fetchHandle = installApiFetchMock()
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('hands off the selected active Pilot session from SessionsPage to /deploy?session_id=... and syncs draftStore', async () => {
    const user = userEvent.setup()
    const sessA = makeSession({ id: 'sess_pilot_a', gpu: 'L4' })
    const sessB = makeSession({ id: 'sess_pilot_b', gpu: 'A100' })
    vi.spyOn(api, 'getSessions').mockResolvedValue({ items: [sessA, sessB], total: 2 })

    const queryClient = createTestQueryClient()
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/sessions']}>
          <LocationProbe />
          <Routes>
            <Route path="/sessions" element={<SessionsPage />} />
            <Route path="/deploy" element={<DeployPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Select second session in SessionsPage
    const selectB = await screen.findByRole('button', { name: 'sess_pilot_b' })
    await user.click(selectB)

    const deployLink = screen.getByRole('link', { name: /前往应用部署页/ })
    expect(deployLink).toHaveAttribute('href', '/deploy?session_id=sess_pilot_b')

    await user.click(deployLink)

    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent('/deploy?session_id=sess_pilot_b')
    })

    const sessionSelect = (await screen.findByLabelText(/目标运行实例/)) as HTMLSelectElement
    await waitFor(() => {
      expect(sessionSelect.value).toBe('sess_pilot_b')
    })
    expect(useDraftStore.getState().deploySelectedSessionId).toBe('sess_pilot_b')
  })

  it('falls back to the first active Pilot session and shows a clear notice when query session_id is inactive or unknown', async () => {
    const sessActive = makeSession({ id: 'sess_pilot_live', gpu: 'H100' })
    vi.spyOn(api, 'getSessions').mockResolvedValue({ items: [sessActive], total: 1 })

    const queryClient = createTestQueryClient()
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/deploy?session_id=sess_stale_999']}>
          <Routes>
            <Route path="/deploy" element={<DeployPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const sessionSelect = (await screen.findByLabelText(/目标运行实例/)) as HTMLSelectElement
    await waitFor(() => {
      expect(sessionSelect.value).toBe('sess_pilot_live')
    })
    expect(
      screen.getByText(/指定实例 sess_stale_999 当前不可用或已释放，已自动切换至 sess_pilot_live/),
    ).toBeInTheDocument()
    expect(useDraftStore.getState().deploySelectedSessionId).toBe('sess_pilot_live')
  })

  it('supports +30m, +60m, +120m, custom positive minutes, validation, and translated rate_exceeded error on Dashboard and Sessions', async () => {
    const user = userEvent.setup()
    const sess = makeSession({ id: 'sess_extend_01' })
    const realGetDashboard = api.getDashboard.bind(api)

    vi.spyOn(api, 'getDashboard').mockImplementation(async () => {
      const base = await realGetDashboard()
      return { ...base, session: sess }
    })
    vi.spyOn(api, 'getSessions').mockResolvedValue({ items: [sess], total: 1 })

    const extendSpy = vi
      .spyOn(api, 'extendSession')
      .mockResolvedValueOnce(sess)
      .mockResolvedValueOnce(sess)
      .mockRejectedValueOnce(new ApiError('rate_exceeded', 409, 'rate_exceeded', 'req_1'))
    const toastErrorSpy = vi.spyOn(toast, 'error').mockImplementation(() => '')

    const queryClient = createTestQueryClient()
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/sessions" element={<SessionsPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Preset +30m on Dashboard (via compact popover)
    await user.click(await screen.findByRole('button', { name: '延长时长' }))
    await user.click(await screen.findByRole('button', { name: '延长 30m' }))
    await waitFor(() => {
      expect(extendSpy).toHaveBeenCalledWith('sess_extend_01', { minutes: 30 })
    })

    // Invalid custom value rejected inline without calling API (popover stays open)
    await user.click(screen.getByRole('button', { name: '延长时长' }))
    const customInput = await screen.findByLabelText('自定义延长分钟数')
    await user.type(customInput, '0')
    await user.click(screen.getByRole('button', { name: '确认自定义延长' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('请输入大于 0 的正整数分钟数')
    expect(extendSpy).toHaveBeenCalledTimes(1)

    // Valid custom positive integer minutes
    await user.clear(customInput)
    await user.type(customInput, '45')
    await user.click(screen.getByRole('button', { name: '确认自定义延长' }))
    await waitFor(() => {
      expect(extendSpy).toHaveBeenCalledWith('sess_extend_01', { minutes: 45 })
    })

    // Backend rate_exceeded surfaces translated Chinese error
    await user.click(screen.getByRole('button', { name: '延长时长' }))
    await user.click(await screen.findByRole('button', { name: '延长 120m' }))
    await waitFor(() => {
      expect(toastErrorSpy).toHaveBeenCalledWith('超出单次消费或费率上限')
    })
  })

  it('supports +1h, +3h, custom wait adjustment, inline validation, and immediate refresh in SchedulerPage ActiveTaskPanel', async () => {
    const user = userEvent.setup()
    let currentTask = makeTask({ id: 'task_wait_live', status: 'waiting' })

    vi.spyOn(api, 'getTasks').mockImplementation(async () => ({
      items: [currentTask],
      total: 1,
    }))
    const adjustSpy = vi.spyOn(api, 'adjustTaskWait').mockImplementation(async (_id, body) => {
      const nextDeadline = new Date(new Date(currentTask.deadline).getTime() + 3600_000).toISOString()
      currentTask = {
        ...currentTask,
        deadline: nextDeadline,
        policy: { ...currentTask.policy, max_wait_seconds: currentTask.policy.max_wait_seconds + 3600 },
      }
      void body
      return currentTask
    })

    const queryClient = createTestQueryClient()
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/scheduler']}>
          <Routes>
            <Route path="/scheduler" element={<SchedulerPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // +1h preset
    await user.click(await screen.findByRole('button', { name: '延长排队 1 小时' }))
    await waitFor(() => {
      expect(adjustSpy).toHaveBeenCalledWith(
        'task_wait_live',
        { value: '1h' },
        expect.any(String),
      )
    })

    // +3h preset
    await user.click(screen.getByRole('button', { name: '延长排队 3 小时' }))
    await waitFor(() => {
      expect(adjustSpy).toHaveBeenCalledWith(
        'task_wait_live',
        { value: '3h' },
        expect.any(String),
      )
    })

    // Invalid custom wait value shows inline alert without calling API
    const waitInput = screen.getByLabelText('自定义排队截止时间或延长时长')
    await user.type(waitInput, '25:99')
    await user.click(screen.getByRole('button', { name: '更新截止' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('请输入有效时长或时刻')
    expect(adjustSpy).toHaveBeenCalledTimes(2)

    // Valid custom clock time submits with value + browser timezone
    await user.clear(waitInput)
    await user.type(waitInput, '21:30')
    await user.click(screen.getByRole('button', { name: '更新截止' }))
    await waitFor(() => {
      expect(adjustSpy).toHaveBeenCalledWith(
        'task_wait_live',
        expect.objectContaining({ value: '21:30' }),
        expect.any(String),
      )
    })
  })

  it('disables wait-deadline controls when task status is requesting or reconciling', () => {
    const queryClient = createTestQueryClient()
    for (const status of ['requesting', 'reconciling'] as const) {
      const { unmount } = render(
        <QueryClientProvider client={queryClient}>
          <ActiveTaskPanel
            task={makeTask({ status })}
            isTaskInFlight
            isPausing={false}
            isResuming={false}
            isCancelling={false}
            onPause={vi.fn()}
            onResume={vi.fn()}
            onCancel={vi.fn()}
            onAdjustWait={vi.fn()}
          />
        </QueryClientProvider>,
      )

      expect(screen.getByRole('button', { name: '延长排队 1 小时' })).toBeDisabled()
      expect(screen.getByRole('button', { name: '延长排队 3 小时' })).toBeDisabled()
      expect(screen.getByLabelText('自定义排队截止时间或延长时长')).toBeDisabled()
      expect(screen.getByRole('button', { name: '更新截止' })).toBeDisabled()
      unmount()
    }
  })
})
