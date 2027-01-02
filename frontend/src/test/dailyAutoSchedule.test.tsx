import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client'
import { api, queryKeys } from '@/api/endpoints'
import { realtimeClient } from '@/api/wsClient'
import { createRealtimeAdapter } from '@/hooks/useRealtimeConnection'
import {
  computeDefaultEndTime,
  detectBrowserTimezone,
  getBrowserTimezone,
  isOvernightWindow,
  validateDailyScheduleForm,
} from '@/components/scheduler/dailyScheduleUtils'
import { AnalyticsPage } from '@/pages/AnalyticsPage'
import { SchedulerPage } from '@/pages/SchedulerPage'
import { SettingsPage } from '@/pages/SettingsPage'
import { useAuthStore } from '@/stores/authStore'
import { DEFAULT_SCHEDULER_DRAFT, useDraftStore } from '@/stores/draftStore'
import type { AutoSchedule } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

function makeAutoSchedule(overrides: Partial<AutoSchedule> = {}): AutoSchedule {
  return {
    enabled: true,
    timezone: 'Asia/Shanghai',
    start_time: '02:00',
    end_time: '04:00',
    weekdays: [1, 2, 3, 4, 5],
    policy: null,
    template_id: null,
    active_now: false,
    current_window_start: null,
    current_window_end: null,
    next_window_start: '2026-01-02T18:00:00Z',
    next_window_end: '2026-01-02T20:00:00Z',
    last_window_key: '2026-01-01T18:00Z/2026-01-01T20:00Z',
    last_triggered_at: '2026-01-01T18:01:00Z',
    last_task_id: 'task_daily_88',
    last_checked_at: '2026-01-01T18:01:00Z',
    last_outcome: 'triggered',
    last_error: null,
    updated_at: '2026-01-01T18:01:00Z',
    ...overrides,
  }
}

function renderRoutes(initialEntries: string[] = ['/scheduler']) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries}>
        <Routes>
          <Route path="/scheduler" element={<SchedulerPage />} />
          <Route path="/analytics" element={<AnalyticsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { ...view, queryClient }
}

describe('Daily Auto-Schedule pure helpers', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('validates equal start/end times, empty weekdays, and detects overnight windows', () => {
    expect(computeDefaultEndTime(2, 2)).toBe('04:00')
    expect(computeDefaultEndTime(23, 2)).toBe('01:00')
    expect(isOvernightWindow('23:00', '02:00')).toBe(true)
    expect(isOvernightWindow('02:00', '04:00')).toBe(false)

    const equalRes = validateDailyScheduleForm({
      timezone: 'UTC',
      start_time: '03:00',
      end_time: '03:00',
      weekdays: [1, 2],
    })
    expect(equalRes.valid).toBe(false)
    expect(equalRes.startEndError).toContain('不能相同')

    const emptyDaysRes = validateDailyScheduleForm({
      timezone: 'UTC',
      start_time: '02:00',
      end_time: '04:00',
      weekdays: [],
    })
    expect(emptyDaysRes.valid).toBe(false)
    expect(emptyDaysRes.weekdaysError).toContain('至少选择')

    const overnightRes = validateDailyScheduleForm({
      timezone: 'Asia/Shanghai',
      start_time: '23:00',
      end_time: '01:00',
      weekdays: [1, 5],
    })
    expect(overnightRes.valid).toBe(true)
  })

  it('detectBrowserTimezone and getBrowserTimezone handle valid, invalid, and throwing Intl results', () => {
    const mockResolvedTimeZone = (timeZone: string) => {
      vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(
        () =>
          ({
            resolvedOptions: () => ({ timeZone }),
          }) as unknown as Intl.DateTimeFormat,
      )
    }

    // Valid IANA timezone
    mockResolvedTimeZone('America/Los_Angeles')
    expect(detectBrowserTimezone()).toBe('America/Los_Angeles')
    expect(getBrowserTimezone()).toBe('America/Los_Angeles')
    expect(getBrowserTimezone('Asia/Taipei')).toBe('America/Los_Angeles')

    // Exactly 64 characters is accepted
    const maxLenTz = 'A'.repeat(64)
    mockResolvedTimeZone(maxLenTz)
    expect(detectBrowserTimezone()).toBe(maxLenTz)
    expect(getBrowserTimezone()).toBe(maxLenTz)

    // Empty string falls back
    mockResolvedTimeZone('')
    expect(detectBrowserTimezone()).toBeUndefined()
    expect(getBrowserTimezone()).toBe('Asia/Shanghai')
    expect(getBrowserTimezone('Asia/Taipei')).toBe('Asia/Taipei')

    // Over 64 characters is rejected
    mockResolvedTimeZone('A'.repeat(65))
    expect(detectBrowserTimezone()).toBeUndefined()
    expect(getBrowserTimezone()).toBe('Asia/Shanghai')
    expect(getBrowserTimezone('Asia/Taipei')).toBe('Asia/Taipei')

    // Leading slash is rejected
    mockResolvedTimeZone('/Etc/UTC')
    expect(detectBrowserTimezone()).toBeUndefined()
    expect(getBrowserTimezone()).toBe('Asia/Shanghai')
    expect(getBrowserTimezone('Asia/Taipei')).toBe('Asia/Taipei')

    // Path traversal '..' is rejected
    mockResolvedTimeZone('Asia/../Shanghai')
    expect(detectBrowserTimezone()).toBeUndefined()
    expect(getBrowserTimezone()).toBe('Asia/Shanghai')
    expect(getBrowserTimezone('Asia/Taipei')).toBe('Asia/Taipei')

    // Intl.DateTimeFormat error falls back
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => {
      throw new Error('Intl unavailable')
    })
    expect(detectBrowserTimezone()).toBeUndefined()
    expect(getBrowserTimezone()).toBe('Asia/Shanghai')
    expect(getBrowserTimezone('Asia/Taipei')).toBe('Asia/Taipei')
  })
})

describe('Daily Auto-Schedule UI & Analytics heatmap handoff', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
    useDraftStore.setState({
      schedulerDraft: DEFAULT_SCHEDULER_DRAFT,
      lastSubmittedScheduler: null,
    })
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('switches between Immediate Task and Daily Auto-Schedule tabs and displays schedule status', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'getAutoSchedule').mockResolvedValue(
      makeAutoSchedule({
        active_now: true,
        current_window_start: '2026-01-01T18:00:00Z',
        current_window_end: '2026-01-01T20:00:00Z',
        last_outcome: 'skipped_error',
        last_error: 'provider_unavailable',
        last_task_id: 'task_daily_99',
      }),
    )

    renderRoutes(['/scheduler'])

    // Default tab is Immediate Task with existing controls intact
    const immediateTab = await screen.findByRole('tab', { name: '立即申请任务' })
    const dailyTab = screen.getByRole('tab', { name: '每日自动定时' })
    expect(immediateTab).toHaveAttribute('aria-selected', 'true')
    expect(dailyTab).toHaveAttribute('aria-selected', 'false')
    expect(
      within(await screen.findByTestId('scheduler-policy-panel')).getByRole('button', {
        name: /开始自动调度申请 GPU/,
      }),
    ).toBeInTheDocument()

    // Switch to Daily Auto-Schedule tab
    await user.click(dailyTab)
    expect(dailyTab).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByText('每日定时调度窗口')).toBeInTheDocument()
    expect(screen.getByText('窗口生效中')).toBeInTheDocument()
    expect(screen.getByText(/task_daily_99/)).toBeInTheDocument()
    expect(screen.getByText(/远端计算服务暂不可用，请稍后重试/)).toBeInTheDocument()
    expect(screen.queryByText(/provider_unavailable/)).not.toBeInTheDocument()

    // Switch back to Immediate Task tab
    await user.click(immediateTab)
    expect(immediateTab).toHaveAttribute('aria-selected', 'true')
    expect(
      within(screen.getByTestId('scheduler-policy-panel')).getByRole('button', {
        name: /开始自动调度申请 GPU/,
      }),
    ).toBeInTheDocument()
  })

  it('submits PUT /api/v1/scheduler/schedule with Idempotency-Key and supports policy override vs default null', async () => {
    const user = userEvent.setup()
    renderRoutes(['/scheduler?tab=daily'])

    const enableSwitch = await screen.findByRole('switch', { name: '启用每日自动定时调度' })
    await user.click(enableSwitch)

    // Choose Asia/Shanghai, 23:00 - 01:00 (overnight window), and verify indicator
    const tzSelect = screen.getByLabelText('时区')
    await user.selectOptions(tzSelect, 'Asia/Shanghai')

    const startInput = screen.getByLabelText('开始时间')
    const endInput = screen.getByLabelText('结束时间')
    await user.clear(startInput)
    await user.type(startInput, '23:00')
    await user.clear(endInput)
    await user.type(endInput, '01:00')

    expect(screen.getByText(/跨午夜窗口/)).toBeInTheDocument()

    // First save with policy left unchecked (policy: null)
    await user.click(screen.getByRole('button', { name: /保存每日定时调度/ }))

    await waitFor(() => {
      const putReqs = fetchHandle.requests.filter(
        (r) => r.method === 'PUT' && r.path === '/scheduler/schedule',
      )
      expect(putReqs).toHaveLength(1)
      expect(putReqs[0].headers.get('Idempotency-Key')).toBeTruthy()
      expect(putReqs[0].body).toMatchObject({
        enabled: true,
        timezone: 'Asia/Shanghai',
        start_time: '23:00',
        end_time: '01:00',
        policy: null,
      })
    })

    // Enable custom policy override and save again -> submits non-null policy with fresh Idempotency-Key
    const overrideCheckbox = screen.getByLabelText(/使用当前 GPU 顺位与策略覆盖默认设置/)
    await user.click(overrideCheckbox)
    await user.click(screen.getByRole('button', { name: /保存每日定时调度/ }))

    await waitFor(() => {
      const putReqs = fetchHandle.requests.filter(
        (r) => r.method === 'PUT' && r.path === '/scheduler/schedule',
      )
      expect(putReqs).toHaveLength(2)
      expect(putReqs[1].headers.get('Idempotency-Key')).toBeTruthy()
      expect(putReqs[1].headers.get('Idempotency-Key')).not.toBe(
        putReqs[0].headers.get('Idempotency-Key'),
      )
      expect((putReqs[1].body as { policy: unknown }).policy).not.toBeNull()
    })
  })

  it('blocks submission on equal start/end times or empty weekdays without sending PUT', async () => {
    const user = userEvent.setup()
    renderRoutes(['/scheduler?tab=daily'])

    const startInput = await screen.findByLabelText('开始时间')
    const endInput = screen.getByLabelText('结束时间')
    await user.clear(startInput)
    await user.type(startInput, '05:00')
    await user.clear(endInput)
    await user.type(endInput, '05:00')

    const saveBtn = screen.getByRole('button', { name: /保存每日定时调度/ })
    expect(saveBtn).toBeDisabled()
    expect(screen.getByText('开始时间与结束时间不能相同')).toBeInTheDocument()
    expect(screen.getByTestId('daily-schedule-validation-summary')).toHaveTextContent(
      '开始时间与结束时间不能相同',
    )

    // Fix end time, then uncheck all 7 weekdays
    await user.clear(endInput)
    await user.type(endInput, '07:00')
    expect(saveBtn).toBeEnabled()
    for (const label of ['周一', '周二', '周三', '周四', '周五', '周六', '周日']) {
      await user.click(screen.getByRole('button', { name: label }))
    }

    expect(saveBtn).toBeDisabled()
    expect(screen.getByText('请至少选择一个生效星期')).toBeInTheDocument()
    expect(screen.getByTestId('daily-schedule-validation-summary')).toHaveTextContent(
      '请至少选择一个生效星期',
    )

    const putReqs = fetchHandle.requests.filter(
      (r) => r.method === 'PUT' && r.path === '/scheduler/schedule',
    )
    expect(putReqs).toHaveLength(0)
  })

  it('shows an actionable inline warning on HTTP 501 read-only response without losing form edits', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'updateAutoSchedule').mockRejectedValue(
      new ApiError('Read-only mode', 501, 'unsupported', 'req_501', null),
    )

    renderRoutes(['/scheduler?tab=daily'])

    const enableSwitch = await screen.findByRole('switch', { name: '启用每日自动定时调度' })
    await user.click(enableSwitch)

    const startInput = screen.getByLabelText('开始时间')
    await user.clear(startInput)
    await user.type(startInput, '03:30')

    await user.click(screen.getByRole('button', { name: /保存每日定时调度/ }))

    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText(/后端只读模式限制/)).toBeInTheDocument()
    expect(within(alert).getByText(/不允许启用每日自动定时调度/)).toBeInTheDocument()

    // Form edits remain intact after 501 failure
    expect(enableSwitch).toHaveAttribute('aria-checked', 'true')
    expect(startInput).toHaveValue('03:30')
  })

  it('invalidates autoSchedule, tasks, and dashboard queries on WebSocket auto_schedule.updated', async () => {
    class MockWebSocket {
      static instances: MockWebSocket[] = []
      onopen: (() => void) | null = null
      onmessage: ((ev: { data: string }) => void) | null = null
      onclose: ((ev: { code: number }) => void) | null = null
      onerror: (() => void) | null = null
      sent: string[] = []
      constructor() {
        MockWebSocket.instances.push(this)
      }
      send(data: string) {
        this.sent.push(data)
      }
      close() {}
    }

    const originalWs = globalThis.WebSocket
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket
    useAuthStore.setState({ operatorToken: 'test-token', authenticated: true })

    const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
    qc.setQueryData(queryKeys.autoSchedule, makeAutoSchedule())
    qc.setQueryData(queryKeys.tasks, { items: [], total: 0 })
    qc.setQueryData(queryKeys.dashboard, { ok: true })
    qc.setQueryData(queryKeys.sessions, { items: [], total: 0 })

    try {
      realtimeClient.connect(createRealtimeAdapter(qc))
      const ws = MockWebSocket.instances[0]
      expect(ws).toBeDefined()
      ws.onopen?.()
      ws.onmessage?.({ data: JSON.stringify({ type: 'ready', latest: 10 }) })

      // Initial ready frame records latest sequence without invalidating active queries
      expect(qc.getQueryState(queryKeys.autoSchedule)?.isInvalidated).toBe(false)
      expect(qc.getQueryState(queryKeys.tasks)?.isInvalidated).toBe(false)
      expect(qc.getQueryState(queryKeys.dashboard)?.isInvalidated).toBe(false)
      expect(qc.getQueryState(queryKeys.sessions)?.isInvalidated).toBe(false)

      ws.onmessage?.({
        data: JSON.stringify({
          sequence: 11,
          type: 'auto_schedule.updated',
          resource_id: 'settings',
          at: '2026-01-01T00:00:00Z',
          log: null,
        }),
      })

      await waitFor(() => {
        expect(qc.getQueryState(queryKeys.autoSchedule)?.isInvalidated).toBe(true)
        expect(qc.getQueryState(queryKeys.tasks)?.isInvalidated).toBe(true)
        expect(qc.getQueryState(queryKeys.dashboard)?.isInvalidated).toBe(true)
      })
      expect(qc.getQueryState(queryKeys.sessions)?.isInvalidated).toBe(false)
    } finally {
      realtimeClient.disconnect()
      globalThis.WebSocket = originalWs
    }
  })

  it('skips invalidation on initial ready and resets cursor on disconnect, while invalidating on cursor reset, sequence gap, and resync_required', async () => {
    class MockWebSocket {
      static instances: MockWebSocket[] = []
      onopen: (() => void) | null = null
      onmessage: ((ev: { data: string }) => void) | null = null
      onclose: ((ev: { code: number }) => void) | null = null
      onerror: (() => void) | null = null
      sent: string[] = []
      constructor() {
        MockWebSocket.instances.push(this)
      }
      send(data: string) {
        this.sent.push(data)
      }
      close() {}
    }

    const originalWs = globalThis.WebSocket
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket
    useAuthStore.setState({ operatorToken: 'test-token', authenticated: true })

    const seedQueries = (qc: QueryClient) => {
      qc.setQueryData(queryKeys.dashboard, { ok: true })
      qc.setQueryData(queryKeys.sessions, { items: [], total: 0 })
    }

    try {
      // 1. Initial ready does not invalidate; disconnect() resets lastSequence so next connect omits `after`
      const qc1 = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
      seedQueries(qc1)
      const invalidateSpy1 = vi.spyOn(qc1, 'invalidateQueries')

      realtimeClient.connect(createRealtimeAdapter(qc1))
      const ws1 = MockWebSocket.instances[0]
      ws1.onopen?.()
      expect(JSON.parse(ws1.sent[0])).toEqual({ type: 'authenticate', token: 'test-token' })

      ws1.onmessage?.({ data: JSON.stringify({ type: 'ready', latest: 20 }) })
      expect(invalidateSpy1).not.toHaveBeenCalled()
      expect(qc1.getQueryState(queryKeys.dashboard)?.isInvalidated).toBe(false)
      expect(qc1.getQueryState(queryKeys.sessions)?.isInvalidated).toBe(false)

      realtimeClient.disconnect()

      // Reconnecting after disconnect starts fresh without `after` and does not invalidate even if latest < previous 20
      realtimeClient.connect(createRealtimeAdapter(qc1))
      const ws2 = MockWebSocket.instances[1]
      ws2.onopen?.()
      expect(JSON.parse(ws2.sent[0])).toEqual({ type: 'authenticate', token: 'test-token' })
      ws2.onmessage?.({ data: JSON.stringify({ type: 'ready', latest: 5 }) })
      expect(invalidateSpy1).not.toHaveBeenCalled()

      // 2. Cursor reset on reconnect (lastSequence > parsed.latest) invalidates all queries
      realtimeClient.reconnectNow()
      const ws3 = MockWebSocket.instances[2]
      ws3.onopen?.()
      expect(JSON.parse(ws3.sent[0])).toEqual({
        type: 'authenticate',
        token: 'test-token',
        after: 5,
      })
      ws3.onmessage?.({ data: JSON.stringify({ type: 'ready', latest: 2 }) })
      await waitFor(() => {
        expect(invalidateSpy1).toHaveBeenCalledTimes(1)
        expect(qc1.getQueryState(queryKeys.dashboard)?.isInvalidated).toBe(true)
        expect(qc1.getQueryState(queryKeys.sessions)?.isInvalidated).toBe(true)
      })

      realtimeClient.disconnect()

      // 3. Sequence gap invalidates all queries
      const qc2 = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
      seedQueries(qc2)
      const invalidateSpy2 = vi.spyOn(qc2, 'invalidateQueries')

      realtimeClient.connect(createRealtimeAdapter(qc2))
      const ws4 = MockWebSocket.instances[3]
      ws4.onopen?.()
      ws4.onmessage?.({ data: JSON.stringify({ type: 'ready', latest: 10 }) })
      expect(invalidateSpy2).not.toHaveBeenCalled()

      ws4.onmessage?.({
        data: JSON.stringify({
          sequence: 12,
          type: 'settings.updated',
          resource_id: null,
          at: '2026-01-01T00:00:00Z',
          log: null,
        }),
      })
      await waitFor(() => {
        expect(invalidateSpy2).toHaveBeenCalledTimes(1)
        expect(qc2.getQueryState(queryKeys.dashboard)?.isInvalidated).toBe(true)
        expect(qc2.getQueryState(queryKeys.sessions)?.isInvalidated).toBe(true)
      })

      realtimeClient.disconnect()

      // 4. resync_required invalidates all queries
      const qc3 = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
      seedQueries(qc3)
      const invalidateSpy3 = vi.spyOn(qc3, 'invalidateQueries')

      realtimeClient.connect(createRealtimeAdapter(qc3))
      const ws5 = MockWebSocket.instances[4]
      ws5.onopen?.()
      ws5.onmessage?.({ data: JSON.stringify({ type: 'ready', latest: 30 }) })
      expect(invalidateSpy3).not.toHaveBeenCalled()

      ws5.onmessage?.({
        data: JSON.stringify({
          sequence: 31,
          type: 'resync_required',
          resource_id: null,
          at: '2026-01-01T00:00:00Z',
          log: null,
        }),
      })
      await waitFor(() => {
        expect(invalidateSpy3).toHaveBeenCalledTimes(1)
        expect(qc3.getQueryState(queryKeys.dashboard)?.isInvalidated).toBe(true)
        expect(qc3.getQueryState(queryKeys.sessions)?.isInvalidated).toBe(true)
      })
    } finally {
      realtimeClient.disconnect()
      globalThis.WebSocket = originalWs
    }
  })

  it('hands off selected 7x24 heatmap cell from /analytics to /scheduler Daily Auto-Schedule with prefill banner', async () => {
    const user = userEvent.setup()
    renderRoutes(['/analytics'])

    // Filter heatmap to L4 GPU
    const gpuSelect = await screen.findByLabelText('热力图 GPU 筛选')
    await user.selectOptions(gpuSelect, 'L4')

    // Click Wednesday (周三) 23:00 cell -> should prefill start=23:00, end=01:00 (overnight +2h), weekday=3, gpu=L4
    const targetCell = await screen.findByRole('button', { name: /周三 .* 23:00/ })
    await user.click(targetCell)
    expect(targetCell).toHaveAttribute('aria-pressed', 'true')

    const scheduleActionBtn = await screen.findByRole('button', { name: /设为每日定时窗口/ })
    await user.click(scheduleActionBtn)

    // Lands on /scheduler in Daily Auto-Schedule mode with prefilled values & dismissible banner
    const dailyTab = await screen.findByRole('tab', { name: '每日自动定时' })
    expect(dailyTab).toHaveAttribute('aria-selected', 'true')

    const prefillBanner = await screen.findByRole('status', { name: '热力图预填提示' })
    expect(prefillBanner).toHaveTextContent(/周三 23:00 - 01:00/)
    expect(prefillBanner).toHaveTextContent(/NVIDIA L4/)

    expect(screen.getByLabelText('开始时间')).toHaveValue('23:00')
    expect(screen.getByLabelText('结束时间')).toHaveValue('01:00')
    expect(screen.getByRole('button', { name: '周三' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: '周一' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByLabelText(/使用当前 GPU 顺位与策略覆盖默认设置/)).toBeChecked()
    expect(screen.getByText(/跨午夜窗口/)).toBeInTheDocument()

    // Dismiss banner
    await user.click(screen.getByRole('button', { name: '关闭预填提示' }))
    expect(screen.queryByRole('status', { name: '热力图预填提示' })).not.toBeInTheDocument()
  })

  it('previews inherited default GPU policy inline and navigates to /settings#default-policy with live cache sync', async () => {
    fetchHandle.restore()
    fetchHandle = installApiFetchMock({ dashboardSession: null })
    const user = userEvent.setup()

    renderRoutes(['/scheduler?tab=daily'])

    const inheritedCard = await screen.findByTestId('inherited-default-policy-card')
    expect(within(inheritedCard).getByText('当前继承的系统默认策略')).toBeInTheDocument()
    expect(within(inheritedCard).getByText('G4 → H100 → A100 (≥78 GB)')).toBeInTheDocument()
    expect(within(inheritedCard).getByText('120 分钟')).toBeInTheDocument()
    expect(within(inheritedCard).getByText('60s → 180s · ×2')).toBeInTheDocument()
    expect(within(inheritedCard).getByText('全局最低显存')).toBeInTheDocument()
    expect(within(inheritedCard).getByText('最高费率')).toBeInTheDocument()

    const settingsLink = within(inheritedCard).getByRole('link', { name: /前往系统设置编辑/ })
    expect(settingsLink).toHaveAttribute('href', '/settings#default-policy')

    await user.click(settingsLink)

    // Lands on /settings#default-policy
    expect(await screen.findByText('默认 GPU 顺位与退避策略')).toBeInTheDocument()
    expect(document.getElementById('default-policy')).toBeInTheDocument()

    // Update default GPU policy: remove G4 and H100, add L4, and update retry initial interval
    const gpuGroup = screen.getByRole('group', { name: '默认候选 GPU 列表' })
    await user.click(within(gpuGroup).getByRole('button', { name: 'G4' }))
    await user.click(within(gpuGroup).getByRole('button', { name: 'H100' }))
    await user.click(within(gpuGroup).getByRole('button', { name: 'L4' }))

    const retryInitInput = screen.getByLabelText('初始重试间隔（秒）')
    await user.clear(retryInitInput)
    await user.type(retryInitInput, '45')

    await user.click(screen.getByRole('button', { name: /保存设置/ }))

    await waitFor(() => {
      const putReqs = fetchHandle.requests.filter(
        (r) => r.method === 'PUT' && r.path === '/settings',
      )
      expect(putReqs).toHaveLength(1)
      expect((putReqs[0].body as { policy: { priority: Array<{ gpu: string }> } }).policy.priority).toEqual([
        { gpu: 'A100', min_vram_mib: 80000 },
        { gpu: 'L4', min_vram_mib: 0 },
      ])
    })
  })
})
