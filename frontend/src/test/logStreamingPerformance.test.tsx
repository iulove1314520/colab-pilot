import * as React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/endpoints'
import { appendUniqueLog, MAX_BUFFERED_LOGS } from '@/api/wsClient'
import { EMPTY_LOGS } from '@/components/ui/logConstants'
import type { Log, Page, Session, Task } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

const renderCounters = {
  logViewer: 0,
}

vi.mock('@/components/ui/LogViewer', async () => {
  const actual = await vi.importActual<typeof import('@/components/ui/LogViewer')>(
    '@/components/ui/LogViewer',
  )
  const InstrumentedLogViewer = React.memo(function InstrumentedLogViewer(
    props: React.ComponentProps<typeof actual.LogViewer>,
  ) {
    renderCounters.logViewer += 1
    return <actual.LogViewer {...props} />
  })
  return {
    ...actual,
    LogViewer: InstrumentedLogViewer,
  }
})

// Import after vi.mock so callers receive the instrumented memoized LogViewer
import { TaskDiagnosticsBody } from '@/components/scheduler/TaskDiagnosticsBody'
import { LogViewer } from '@/components/ui/LogViewer'
import { SessionsPage } from '@/pages/SessionsPage'

function makeLog(index: number, overrides: Partial<Log> = {}): Log {
  return {
    id: `log_${index}`,
    resource_id: 'res_01',
    at: '2026-01-01T08:09:10Z',
    level: 'info',
    gpu: 'L4',
    code: null,
    message: `stream message ${index}`,
    ...overrides,
  }
}

function setScrollMetrics(
  el: HTMLElement,
  metrics: { scrollHeight: number; clientHeight: number; scrollTop: number },
) {
  Object.defineProperty(el, 'scrollHeight', {
    configurable: true,
    value: metrics.scrollHeight,
  })
  Object.defineProperty(el, 'clientHeight', {
    configurable: true,
    value: metrics.clientHeight,
  })
  el.scrollTop = metrics.scrollTop
}

function renderWithProviders(ui: React.ReactElement, initialPath = '/sessions') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialPath]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('wsClient appendUniqueLog bounded buffer & O(1) dedup', () => {
  it('deduplicates existing IDs without mutating or incrementing total', () => {
    const initial: Page<Log> = { items: [makeLog(1), makeLog(2)], total: 2 }

    const dupResult = appendUniqueLog(initial, makeLog(2))
    expect(dupResult).toBe(initial)
    expect(dupResult?.total).toBe(2)

    const next = appendUniqueLog(initial, makeLog(3))
    expect(next).not.toBe(initial)
    expect(next?.items.map((item) => item.id)).toEqual(['log_1', 'log_2', 'log_3'])
    expect(next?.total).toBe(3)

    // Subsequent duplicate against the transferred WeakMap Set also short-circuits
    const dupAfterAppend = appendUniqueLog(next, makeLog(3))
    expect(dupAfterAppend).toBe(next)
    expect(dupAfterAppend?.total).toBe(3)
  })

  it('caps buffered items at MAX_BUFFERED_LOGS while preserving total and trimming oldest entries', () => {
    expect(MAX_BUFFERED_LOGS).toBe(500)
    let page: Page<Log> | undefined = { items: [], total: 0 }

    const totalStreamed = MAX_BUFFERED_LOGS + 120
    for (let i = 1; i <= totalStreamed; i += 1) {
      page = appendUniqueLog(page, makeLog(i))
    }

    expect(page).toBeDefined()
    expect(page!.items).toHaveLength(MAX_BUFFERED_LOGS)
    expect(page!.total).toBe(totalStreamed)
    expect(page!.items[0].id).toBe(`log_${totalStreamed - MAX_BUFFERED_LOGS + 1}`)
    expect(page!.items[page!.items.length - 1].id).toBe(`log_${totalStreamed}`)

    // Still-buffered ID is deduplicated
    const dupBuffered = appendUniqueLog(page, makeLog(totalStreamed))
    expect(dupBuffered).toBe(page)

    // Evicted ID was removed from the seen Set on trim
    const reseenEvicted = appendUniqueLog(page, makeLog(1))
    expect(reseenEvicted).not.toBe(page)
    expect(reseenEvicted!.items).toHaveLength(MAX_BUFFERED_LOGS)
    expect(reseenEvicted!.items[reseenEvicted!.items.length - 1].id).toBe('log_1')
    expect(reseenEvicted!.total).toBe(totalStreamed + 1)
  })

  it('re-seeds the seen Set on cache miss when HTTP polling replaces the cached Page object', () => {
    const polledPage: Page<Log> = {
      items: [makeLog(10), makeLog(11), makeLog(12)],
      total: 12,
    }

    // Fresh object reference not in WeakMap -> seeds Set and deduplicates log_11
    expect(appendUniqueLog(polledPage, makeLog(11))).toBe(polledPage)

    const appended = appendUniqueLog(polledPage, makeLog(13))
    expect(appended?.items.map((item) => item.id)).toEqual([
      'log_10',
      'log_11',
      'log_12',
      'log_13',
    ])
    expect(appended?.total).toBe(13)
  })

  it('returns undefined when prev cache entry is undefined', () => {
    expect(appendUniqueLog(undefined, makeLog(1))).toBeUndefined()
  })
})

describe('LogViewer auto-scroll at MAX_BUFFERED_LOGS and hoisted formatter', () => {
  it('continues auto-scrolling when new logs arrive while length remains capped at MAX_BUFFERED_LOGS', () => {
    const cappedLogs = Array.from({ length: MAX_BUFFERED_LOGS }, (_, i) => makeLog(i + 1))
    const { rerender } = render(<LogViewer logs={cappedLogs} title="缓冲日志" />)

    const container = screen.getByRole('log', { name: '缓冲日志' })
    setScrollMetrics(container, { scrollHeight: 1200, clientHeight: 200, scrollTop: 1000 })

    // Slide window by 1: length remains MAX_BUFFERED_LOGS (500), last ID changes
    const nextCappedLogs = [...cappedLogs.slice(1), makeLog(MAX_BUFFERED_LOGS + 1)]
    expect(nextCappedLogs).toHaveLength(MAX_BUFFERED_LOGS)

    setScrollMetrics(container, { scrollHeight: 1350, clientHeight: 200, scrollTop: 1000 })
    rerender(<LogViewer logs={nextCappedLogs} title="缓冲日志" />)

    expect(container.scrollTop).toBe(1350)
  })

  it('formats zh-CN 24-hour timestamps consistently in rows and clipboard copy', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    const entry = makeLog(1, { at: '2026-01-01T08:09:10Z', code: 'capacity_exhausted' })
    const expectedTime = new Date(entry.at).toLocaleTimeString('zh-CN', { hour12: false })

    render(<LogViewer logs={[entry]} title="格式测试" />)
    expect(screen.getByText(expectedTime)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '复制' }))
    expect(writeText).toHaveBeenCalledWith(
      `${expectedTime} [INFO] [L4] (capacity_exhausted) stream message 1`,
    )
  })

  it('skips re-renders when parent re-renders with stable EMPTY_LOGS reference', () => {
    renderCounters.logViewer = 0
    const { rerender } = render(<LogViewer logs={EMPTY_LOGS} title="空日志" />)
    expect(renderCounters.logViewer).toBe(1)

    rerender(<LogViewer logs={EMPTY_LOGS} title="空日志" />)
    expect(renderCounters.logViewer).toBe(1)
  })
})

describe('1-second timer isolation from LogViewer', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
    renderCounters.logViewer = 0
  })

  afterEach(() => {
    vi.useRealTimers()
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('does not re-render LogViewer on 1-second countdown ticks in SessionsPage', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    const baseNow = new Date('2026-01-01T00:00:00Z').getTime()
    vi.setSystemTime(baseNow)

    const session: Session = {
      id: 'sess_timer_01',
      account_id: 'acc_primary',
      task_id: null,
      ownership: 'pilot',
      status: 'active',
      gpu: 'L4',
      region: 'us-central1',
      started_at: new Date(baseNow - 120_000).toISOString(),
      ended_at: null,
      uptime_seconds: 120,
      claim_by: null,
      stop_at: new Date(baseNow + 90_000).toISOString(),
      watchdog: 'armed',
      access: 'private_tunnel',
      rate: { cu_per_hour: 1.96, source: 'measured', observed_at: new Date(baseNow).toISOString() },
      estimated_cu: 0.06,
      metrics: {
        gpu_name: 'NVIDIA L4',
        gpu_percent: 42,
        vram_used_mib: 4096,
        vram_total_mib: 24576,
        cpu_percent: 18,
        memory_percent: 30,
        disk_percent: 25,
        source: 'operator_ssh',
        sampled_at: new Date(baseNow - 10_000).toISOString(),
      },
    }

    vi.spyOn(api, 'getSessions').mockResolvedValue({ items: [session], total: 1 })
    vi.spyOn(api, 'getSessionMetrics').mockResolvedValue(session.metrics)
    vi.spyOn(api, 'getSessionLogs').mockResolvedValue({
      items: [makeLog(1, { resource_id: session.id })],
      total: 1,
    })

    renderWithProviders(<SessionsPage />, '/sessions')

    expect(await screen.findByText('stream message 1')).toBeInTheDocument()
    expect(screen.getAllByText('自动停止 01:30').length).toBeGreaterThan(0)

    const baselineLogViewerRenders = renderCounters.logViewer
    expect(baselineLogViewerRenders).toBeGreaterThan(0)

    // Advance 5 seconds (5 interval ticks)
    act(() => {
      vi.advanceTimersByTime(5000)
    })

    // Leaf countdown updated, while LogViewer had 0 additional renders
    expect(screen.getAllByText('自动停止 01:25').length).toBeGreaterThan(0)
    expect(renderCounters.logViewer).toBe(baselineLogViewerRenders)
  })

  it('does not re-render LogViewer on 1-second timer ticks in TaskDiagnosticsBody', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    const baseNow = new Date('2026-01-01T00:05:00Z').getTime()
    vi.setSystemTime(baseNow)

    const task: Task = {
      id: 'task_timer_01',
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
      status: 'waiting',
      created_at: new Date(baseNow - 60_000).toISOString(),
      deadline: new Date(baseNow + 3540_000).toISOString(),
      next_attempt_at: new Date(baseNow + 45_000).toISOString(),
      attempts: 2,
      current_gpu: 'L4',
      session_id: null,
      error: null,
      finished_at: null,
    }

    vi.spyOn(api, 'getTaskLogs').mockResolvedValue({
      items: [makeLog(1, { resource_id: task.id })],
      total: 1,
    })
    vi.spyOn(api, 'getTaskAttempts').mockResolvedValue({
      items: [],
      total: 0,
    })

    renderWithProviders(<TaskDiagnosticsBody task={task} isTaskInFlight={true} />, '/scheduler')

    expect(await screen.findByText('stream message 1')).toBeInTheDocument()
    expect(screen.getByText('1m 00s')).toBeInTheDocument()
    expect(screen.getByText('00:45')).toBeInTheDocument()

    const baselineLogViewerRenders = renderCounters.logViewer
    expect(baselineLogViewerRenders).toBeGreaterThan(0)

    // Advance 5 seconds (5 interval ticks)
    act(() => {
      vi.advanceTimersByTime(5000)
    })

    // Leaf summary counters updated, while LogViewer had 0 additional renders
    expect(screen.getByText('1m 05s')).toBeInTheDocument()
    expect(screen.getByText('00:40')).toBeInTheDocument()
    expect(renderCounters.logViewer).toBe(baselineLogViewerRenders)
  })
})
