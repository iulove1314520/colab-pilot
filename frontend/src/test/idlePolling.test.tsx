import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/endpoints'
import { DeployPage } from '@/pages/DeployPage'
import { SchedulerPage } from '@/pages/SchedulerPage'
import { DEFAULT_SCHEDULER_DRAFT, useDraftStore } from '@/stores/draftStore'
import { useUiStore } from '@/stores/uiStore'
import type { Deployment, Task } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

function makeDeployment(overrides: Partial<Deployment> = {}): Deployment {
  return {
    id: 'dep_01',
    session_id: 'sess_pilot_01',
    template_id: 'tpl_comfyui',
    status: 'succeeded',
    created_at: '2026-01-01T00:00:00Z',
    finished_at: '2026-01-01T00:02:00Z',
    error: null,
    configuration: {
      name: 'ComfyUI Flux Studio',
      kind: 'comfyui',
      parameters: { port: 8188 },
      plugin: null,
    },
    stages: [],
    ...overrides,
  }
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task_poll_01',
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
    status: 'succeeded',
    created_at: '2026-01-01T00:00:00Z',
    deadline: '2026-01-01T02:00:00Z',
    next_attempt_at: null,
    attempts: 1,
    current_gpu: 'L4',
    session_id: 'sess_pilot_01',
    error: null,
    finished_at: '2026-01-01T00:03:00Z',
    ...overrides,
  }
}

async function flushAsync() {
  for (let i = 0; i < 3; i += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50)
    })
  }
}

async function renderWithProviders(element: React.ReactElement, initialEntries: string[]) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  const rendered = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries}>{element}</MemoryRouter>
    </QueryClientProvider>,
  )
  await flushAsync()
  return rendered
}

describe('Idle view polling suppression and WebSocket fallback gating', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    vi.useFakeTimers()
    fetchHandle = installApiFetchMock()
    useUiStore.setState({ wsState: 'connected' })
    useDraftStore.setState({
      deploySelectedSessionId: '',
      deploySelectedTemplateId: '',
      deploySelectedKind: '',
      schedulerDraft: DEFAULT_SCHEDULER_DRAFT,
      lastSubmittedScheduler: null,
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    fetchHandle.restore()
    vi.restoreAllMocks()
    useUiStore.setState({ wsState: 'disconnected' })
  })

  it('keeps idle /deploy polling at <= 2 req/min when WebSocket is connected (only /health)', async () => {
    const completed = makeDeployment({ id: 'dep_done_01', status: 'succeeded' })
    vi.spyOn(api, 'getLastDeployment').mockResolvedValue(completed)
    vi.spyOn(api, 'getDeployments').mockResolvedValue({ items: [completed], total: 1 })
    vi.spyOn(api, 'getDeploymentLogs').mockResolvedValue({ items: [], total: 0 })

    await renderWithProviders(<DeployPage />, ['/deploy'])
    expect(screen.getByText('部署分阶段进度与实时日志')).toBeInTheDocument()

    // Clear initial mount requests and measure steady-state 60s window
    const baselineCount = fetchHandle.requests.length

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })

    const steadyStateRequests = fetchHandle.requests.slice(baselineCount)
    expect(steadyStateRequests.length).toBeLessThanOrEqual(2)
    expect(steadyStateRequests.map((r) => r.path)).toEqual(
      Array(steadyStateRequests.length).fill('/system/health'),
    )
  })

  it('keeps completed /deploy deployment queries paused even during WebSocket reconnecting fallback', async () => {
    useUiStore.setState({ wsState: 'reconnecting' })
    const completed = makeDeployment({ id: 'dep_done_02', status: 'succeeded' })
    const lastDepSpy = vi.spyOn(api, 'getLastDeployment').mockResolvedValue(completed)
    const depsSpy = vi.spyOn(api, 'getDeployments').mockResolvedValue({ items: [completed], total: 1 })
    const logsSpy = vi.spyOn(api, 'getDeploymentLogs').mockResolvedValue({ items: [], total: 0 })

    await renderWithProviders(<DeployPage />, ['/deploy'])

    const initialLastDep = lastDepSpy.mock.calls.length
    const initialDeps = depsSpy.mock.calls.length
    const initialLogs = logsSpy.mock.calls.length

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000)
    })

    expect(lastDepSpy.mock.calls.length).toBe(initialLastDep)
    expect(depsSpy.mock.calls.length).toBe(initialDeps)
    expect(logsSpy.mock.calls.length).toBe(initialLogs)
  })

  it('resumes active /deploy polling on WS disconnect and pauses again on WS reconnect without reload', async () => {
    const running = makeDeployment({ id: 'dep_live_01', status: 'running', finished_at: null })
    const lastDepSpy = vi.spyOn(api, 'getLastDeployment').mockResolvedValue(running)
    const depsSpy = vi.spyOn(api, 'getDeployments').mockResolvedValue({ items: [running], total: 1 })
    const logsSpy = vi.spyOn(api, 'getDeploymentLogs').mockResolvedValue({ items: [], total: 0 })

    await renderWithProviders(<DeployPage />, ['/deploy'])

    const afterMountLastDep = lastDepSpy.mock.calls.length
    const afterMountDeps = depsSpy.mock.calls.length
    const afterMountLogs = logsSpy.mock.calls.length

    // While WS is connected, no deployment polls fire
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000)
    })
    expect(lastDepSpy.mock.calls.length).toBe(afterMountLastDep)
    expect(depsSpy.mock.calls.length).toBe(afterMountDeps)
    expect(logsSpy.mock.calls.length).toBe(afterMountLogs)

    // Transition WS to reconnecting -> active deployment hooks immediately resume 4s fallback polling
    act(() => {
      useUiStore.setState({ wsState: 'reconnecting' })
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_500)
    })
    expect(lastDepSpy.mock.calls.length).toBeGreaterThan(afterMountLastDep)
    expect(depsSpy.mock.calls.length).toBeGreaterThan(afterMountDeps)
    expect(logsSpy.mock.calls.length).toBeGreaterThan(afterMountLogs)

    // Transition WS back to connected -> polling pauses again
    act(() => {
      useUiStore.setState({ wsState: 'connected' })
    })
    const afterReconnectLastDep = lastDepSpy.mock.calls.length
    const afterReconnectDeps = depsSpy.mock.calls.length
    const afterReconnectLogs = logsSpy.mock.calls.length

    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000)
    })
    expect(lastDepSpy.mock.calls.length).toBe(afterReconnectLastDep)
    expect(depsSpy.mock.calls.length).toBe(afterReconnectDeps)
    expect(logsSpy.mock.calls.length).toBe(afterReconnectLogs)
  })

  it('never polls immediate tasks on /scheduler?tab=daily even during WebSocket reconnecting fallback', async () => {
    useUiStore.setState({ wsState: 'reconnecting' })
    const tasksSpy = vi.spyOn(api, 'getTasks').mockResolvedValue({
      items: [makeTask({ id: 'task_live_daily', status: 'waiting', finished_at: null })],
      total: 1,
    })

    await renderWithProviders(<SchedulerPage />, ['/scheduler?tab=daily'])

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000)
    })

    expect(tasksSpy).not.toHaveBeenCalled()
  })

  it('keeps finished /scheduler tasks paused during WS fallback and resumes polling for in-flight tasks', async () => {
    useUiStore.setState({ wsState: 'reconnecting' })
    const finishedTask = makeTask({ id: 'task_done_01', status: 'succeeded' })
    const tasksSpy = vi.spyOn(api, 'getTasks').mockResolvedValue({
      items: [finishedTask],
      total: 1,
    })

    const { unmount } = await renderWithProviders(<SchedulerPage />, ['/scheduler'])

    const initialCalls = tasksSpy.mock.calls.length
    expect(initialCalls).toBe(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(16_000)
    })
    expect(tasksSpy.mock.calls.length).toBe(initialCalls)
    unmount()

    // Now test in-flight task: paused when connected, resumes on reconnecting
    useUiStore.setState({ wsState: 'connected' })
    const inFlightTask = makeTask({ id: 'task_live_01', status: 'waiting', finished_at: null })
    tasksSpy.mockClear()
    tasksSpy.mockResolvedValue({ items: [inFlightTask], total: 1 })
    const taskLogsSpy = vi.spyOn(api, 'getTaskLogs').mockResolvedValue({ items: [], total: 0 })
    const taskAttemptsSpy = vi
      .spyOn(api, 'getTaskAttempts')
      .mockResolvedValue({ items: [], total: 0 })

    await renderWithProviders(<SchedulerPage />, ['/scheduler'])

    const afterMountTasks = tasksSpy.mock.calls.length
    const afterMountLogs = taskLogsSpy.mock.calls.length
    const afterMountAttempts = taskAttemptsSpy.mock.calls.length

    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000)
    })
    expect(tasksSpy.mock.calls.length).toBe(afterMountTasks)
    expect(taskLogsSpy.mock.calls.length).toBe(afterMountLogs)
    expect(taskAttemptsSpy.mock.calls.length).toBe(afterMountAttempts)

    act(() => {
      useUiStore.setState({ wsState: 'reconnecting' })
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_500)
    })
    expect(tasksSpy.mock.calls.length).toBeGreaterThan(afterMountTasks)
    expect(taskLogsSpy.mock.calls.length).toBeGreaterThan(afterMountLogs)
    expect(taskAttemptsSpy.mock.calls.length).toBeGreaterThan(afterMountAttempts)
  })
})
