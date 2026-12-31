import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/endpoints'
import { ActiveTaskPanel } from '@/components/scheduler/ActiveTaskPanel'
import { SchedulerPage } from '@/pages/SchedulerPage'
import type { Task } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task_failed_01',
    account_id: 'acc_primary',
    policy: {
      priority: [{ gpu: 'L4', min_vram_mib: 0 }],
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
    status: 'failed',
    created_at: '2026-01-01T00:00:00Z',
    deadline: '2026-01-01T02:00:00Z',
    next_attempt_at: null,
    attempts: 3,
    current_gpu: 'L4',
    session_id: null,
    error: 'capacity_exhausted',
    finished_at: '2026-01-01T00:10:00Z',
    ...overrides,
  }
}

function renderWithQuery(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('Scheduler Task.error ErrorCode rendering', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
  })

  afterEach(() => {
    fetchHandle.restore()
  })

  it('renders backend ErrorCode string cleanly in ActiveTaskPanel for a failed task', async () => {
    const task = makeTask({ status: 'failed', error: 'quota_exceeded' })

    renderWithQuery(
      <ActiveTaskPanel
        task={task}
        isTaskInFlight={false}
        isPausing={false}
        isResuming={false}
        isCancelling={false}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onCancel={vi.fn()}
      />,
    )

    expect(await screen.findByText('最近一次错误：')).toBeInTheDocument()
    expect(screen.getByText('账号配额已用尽')).toBeInTheDocument()
    expect(screen.queryByText('quota_exceeded')).not.toBeInTheDocument()
    expect(screen.queryByText(/undefined/i)).not.toBeInTheDocument()
  })

  it('renders ErrorCode string in SchedulerPage when API returns a waiting or failed task', async () => {
    const failedTask = makeTask({
      id: 'task_err_live',
      status: 'waiting',
      error: 'capacity_exhausted',
      finished_at: null,
      next_attempt_at: new Date(Date.now() + 60_000).toISOString(),
    })

    const tasksSpy = vi
      .spyOn(api, 'getTasks')
      .mockResolvedValue({ items: [failedTask], total: 1 })

    try {
      renderWithQuery(<SchedulerPage />)

      expect(await screen.findByText('task_err_live')).toBeInTheDocument()
      expect(screen.getByText('最近一次错误：')).toBeInTheDocument()
      expect(screen.getByText('当前 GPU 资源不足')).toBeInTheDocument()
      expect(screen.queryByText('capacity_exhausted')).not.toBeInTheDocument()
      expect(screen.queryByText(/undefined/i)).not.toBeInTheDocument()
    } finally {
      tasksSpy.mockRestore()
    }
  })

  it('supports GET and PUT /api/v1/scheduler/schedule in mock mode with generated AutoSchedule types', async () => {
    const initial = await api.getAutoSchedule()
    expect(initial.timezone).toBe('UTC')
    expect(initial.enabled).toBe(false)

    const updated = await api.updateAutoSchedule({
      enabled: true,
      timezone: 'Asia/Taipei',
      start_time: '02:00',
      end_time: '08:00',
      weekdays: [1, 2, 3, 4, 5],
      policy: null,
      template_id: null,
    })
    expect(updated.enabled).toBe(true)
    expect(updated.timezone).toBe('Asia/Taipei')
    expect(updated.weekdays).toEqual([1, 2, 3, 4, 5])
    expect(updated.updated_at).not.toBeNull()
  })
})
