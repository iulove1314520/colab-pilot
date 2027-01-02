import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/endpoints'
import {
  formatLocalTimezoneLabel,
  localDateExclusiveEndToIso,
  localDateStartToIso,
} from '@/lib/historyDateRange'
import { HistoryPage } from '@/pages/HistoryPage'
import type { HistoryItem } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

function renderHistoryPage() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/history']}>
        <Routes>
          <Route path="/history" element={<HistoryPage />} />
          <Route path="/scheduler" element={<div data-testid="scheduler-route">GPU 调度页</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function makeHistoryItem(id: string, gpu: 'T4' | 'L4' | 'A100' = 'L4'): HistoryItem {
  return {
    task: {
      id: `task_${id}`,
      account_id: 'acc_primary',
      policy: {
        priority: [{ gpu, min_vram_mib: 0 }],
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
      status: 'succeeded',
      created_at: '2026-06-15T10:00:00Z',
      deadline: '2026-06-15T11:00:00Z',
      next_attempt_at: null,
      attempts: 1,
      current_gpu: gpu,
      session_id: null,
      error: null,
      finished_at: '2026-06-15T10:01:00Z',
    },
    session: null,
    wait_seconds: 60,
    measured_cu: 2.5,
  }
}

/**
 * Compute UTC epoch ms for a local wall-clock midnight (year, monthIndex, day) in an
 * arbitrary IANA timezone using Intl.DateTimeFormat, so DST tests are deterministic
 * regardless of the host/CI TZ environment variable.
 */
function wallClockMidnightUtcMs(
  year: number,
  monthIndex: number,
  day: number,
  timeZone: string,
): number {
  const normalizedUtc = new Date(Date.UTC(year, monthIndex, day, 0, 0, 0, 0))
  const targetYear = normalizedUtc.getUTCFullYear()
  const targetMonth = normalizedUtc.getUTCMonth() + 1
  const targetDay = normalizedUtc.getUTCDate()

  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })

  // First guess: treat target wall clock as UTC, then adjust by the timezone's offset at that instant.
  let guess = Date.UTC(targetYear, targetMonth - 1, targetDay, 0, 0, 0, 0)
  for (let i = 0; i < 2; i += 1) {
    const parts = Object.fromEntries(
      formatter.formatToParts(new Date(guess)).map((p) => [p.type, Number(p.value)]),
    )
    const renderedAsUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    )
    const targetAsUtc = Date.UTC(targetYear, targetMonth - 1, targetDay, 0, 0, 0, 0)
    guess += targetAsUtc - renderedAsUtc
  }
  return guess
}

function stubLocalDateTimeZone(timeZone: string) {
  const RealDate = Date

  class ZonedDate extends RealDate {
    constructor(...args: unknown[]) {
      if (
        args.length >= 3 &&
        typeof args[0] === 'number' &&
        typeof args[1] === 'number' &&
        typeof args[2] === 'number'
      ) {
        super(wallClockMidnightUtcMs(args[0], args[1], args[2], timeZone))
        return
      }
      if (args.length === 0) {
        super()
      } else {
        super(args[0] as string | number | Date)
      }
    }

    override getFullYear(): number {
      return Number(
        new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric' }).format(this),
      )
    }

    override getMonth(): number {
      return (
        Number(new Intl.DateTimeFormat('en-US', { timeZone, month: 'numeric' }).format(this)) - 1
      )
    }

    override getDate(): number {
      return Number(new Intl.DateTimeFormat('en-US', { timeZone, day: 'numeric' }).format(this))
    }
  }

  vi.stubGlobal('Date', ZonedDate)
  return () => vi.unstubAllGlobals()
}

describe('historyDateRange local boundary conversion', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('converts local calendar dates to [local 00:00, next-day local 00:00) UTC ISO bounds', () => {
    const start = localDateStartToIso('2026-06-15')
    const end = localDateExclusiveEndToIso('2026-06-15')

    expect(start).toBe(new Date(2026, 5, 15, 0, 0, 0, 0).toISOString())
    expect(end).toBe(new Date(2026, 5, 16, 0, 0, 0, 0).toISOString())
    expect(Date.parse(end!) - Date.parse(start!)).toBe(24 * 60 * 60 * 1000)
  })

  it('handles month, leap-day, and year rollovers accurately', () => {
    expect(localDateExclusiveEndToIso('2026-01-31')).toBe(
      new Date(2026, 1, 1, 0, 0, 0, 0).toISOString(),
    )
    expect(localDateExclusiveEndToIso('2024-02-29')).toBe(
      new Date(2024, 2, 1, 0, 0, 0, 0).toISOString(),
    )
    expect(localDateExclusiveEndToIso('2026-12-31')).toBe(
      new Date(2027, 0, 1, 0, 0, 0, 0).toISOString(),
    )
  })

  it('returns undefined for empty or invalid calendar date strings', () => {
    expect(localDateStartToIso('')).toBeUndefined()
    expect(localDateExclusiveEndToIso('')).toBeUndefined()
    expect(localDateStartToIso('not-a-date')).toBeUndefined()
    expect(localDateStartToIso('2026-02-31')).toBeUndefined()
    expect(localDateExclusiveEndToIso('2026-02-31')).toBeUndefined()
  })

  it('shifts UTC+8 (Asia/Shanghai) local calendar days to exact UTC RFC 3339 boundaries', () => {
    stubLocalDateTimeZone('Asia/Shanghai')

    expect(localDateStartToIso('2026-06-15')).toBe('2026-06-14T16:00:00.000Z')
    expect(localDateExclusiveEndToIso('2026-06-15')).toBe('2026-06-15T16:00:00.000Z')
  })

  it('preserves exact 23-hour spring-forward and 25-hour fall-back windows across DST transitions', () => {
    stubLocalDateTimeZone('America/Los_Angeles')

    // Spring-forward: 2026-03-08 (PST UTC-8 -> PDT UTC-7) is 23 hours long
    const springStart = localDateStartToIso('2026-03-08')
    const springEnd = localDateExclusiveEndToIso('2026-03-08')
    expect(springStart).toBe('2026-03-08T08:00:00.000Z')
    expect(springEnd).toBe('2026-03-09T07:00:00.000Z')
    expect(Date.parse(springEnd!) - Date.parse(springStart!)).toBe(23 * 60 * 60 * 1000)

    // Fall-back: 2026-11-01 (PDT UTC-7 -> PST UTC-8) is 25 hours long
    const fallStart = localDateStartToIso('2026-11-01')
    const fallEnd = localDateExclusiveEndToIso('2026-11-01')
    expect(fallStart).toBe('2026-11-01T07:00:00.000Z')
    expect(fallEnd).toBe('2026-11-02T08:00:00.000Z')
    expect(Date.parse(fallEnd!) - Date.parse(fallStart!)).toBe(25 * 60 * 60 * 1000)
  })

  it('formats positive, negative, zero, and fractional local timezone offsets', () => {
    const fakeDate = (tzOffsetMinutes: number) =>
      ({ getTimezoneOffset: () => tzOffsetMinutes }) as unknown as Date

    expect(formatLocalTimezoneLabel(fakeDate(-480))).toBe('本地时区 · UTC+8')
    expect(formatLocalTimezoneLabel(fakeDate(480))).toBe('本地时区 · UTC-8')
    expect(formatLocalTimezoneLabel(fakeDate(0))).toBe('本地时区 · UTC+0')
    expect(formatLocalTimezoneLabel(fakeDate(-330))).toBe('本地时区 · UTC+5:30')
  })
})

describe('HistoryPage labeled filters, inverted-range suppression, and one-click reset', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('renders visible filter labels, range separator, timezone caption, and binds min/max bounds', async () => {
    vi.spyOn(api, 'getHistory').mockResolvedValue({
      items: [makeHistoryItem('1')],
      total: 1,
    })

    renderHistoryPage()

    const table = await screen.findByRole('table')
    expect(within(table).getByText('task_1')).toBeInTheDocument()
    expect(screen.getByText('GPU', { selector: 'label' })).toBeInTheDocument()
    expect(screen.getByText('状态', { selector: 'label' })).toBeInTheDocument()
    expect(screen.getByText('起始日期', { selector: 'label' })).toBeInTheDocument()
    expect(screen.getByText('结束日期', { selector: 'label' })).toBeInTheDocument()
    expect(screen.getByText('至')).toBeInTheDocument()
    expect(screen.getByText(formatLocalTimezoneLabel())).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /重置筛选/ })).not.toBeInTheDocument()

    // Status filter only exposes TaskState options and excludes SessionState 'released'
    const statusSelect = screen.getByLabelText('按状态筛选')
    const statusOptionValues = within(statusSelect)
      .getAllByRole('option')
      .map((opt) => (opt as HTMLOptionElement).value)
    expect(statusOptionValues).toEqual(['ALL', 'succeeded', 'timed_out', 'failed', 'cancelled'])
    expect(statusOptionValues).not.toContain('released')
    expect(within(statusSelect).queryByText('已释放')).not.toBeInTheDocument()

    // CSV export button clarifies single-page scope before click
    const exportBtn = screen.getByRole('button', { name: /导出当前页 CSV/ })
    expect(exportBtn).toBeEnabled()
    expect(exportBtn).toHaveAttribute('title', expect.stringContaining('当前页'))
    expect(exportBtn).toHaveAttribute('title', expect.stringContaining('10'))

    const startInput = screen.getByLabelText('起始日期')
    const endInput = screen.getByLabelText('结束日期')

    fireEvent.change(startInput, { target: { value: '2026-06-15' } })
    expect(endInput).toHaveAttribute('min', '2026-06-15')

    fireEvent.change(endInput, { target: { value: '2026-06-15' } })
    expect(startInput).toHaveAttribute('max', '2026-06-15')

    await waitFor(() => {
      expect(api.getHistory).toHaveBeenLastCalledWith(
        expect.objectContaining({
          from: localDateStartToIso('2026-06-15'),
          to: localDateExclusiveEndToIso('2026-06-15'),
        }),
      )
    })
  })

  it('shows inline validation error and suppresses /api/v1/history requests when dateFrom > dateTo', async () => {
    const getHistorySpy = vi.spyOn(api, 'getHistory').mockResolvedValue({
      items: [makeHistoryItem('valid')],
      total: 1,
    })

    renderHistoryPage()
    const table = await screen.findByRole('table')
    expect(within(table).getByText('task_valid')).toBeInTheDocument()

    const startInput = screen.getByLabelText('起始日期')
    const endInput = screen.getByLabelText('结束日期')

    // Set a valid range first
    fireEvent.change(startInput, { target: { value: '2026-06-10' } })
    fireEvent.change(endInput, { target: { value: '2026-06-15' } })
    await waitFor(() => {
      expect(getHistorySpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          from: localDateStartToIso('2026-06-10'),
          to: localDateExclusiveEndToIso('2026-06-15'),
        }),
      )
    })

    const callsBeforeInvalid = getHistorySpy.mock.calls.length

    // Enter an inverted date range (start > end)
    fireEvent.change(startInput, { target: { value: '2026-06-20' } })

    expect(screen.getByRole('alert')).toHaveTextContent('起始日期不能晚于结束日期')
    expect(startInput).toHaveAttribute('aria-invalid', 'true')
    expect(endInput).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('button', { name: /导出当前页 CSV/ })).toBeDisabled()

    // Stale cached rows and stale total count are suppressed under invalid date range
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.queryByText('task_valid')).not.toBeInTheDocument()
    expect(screen.queryByText('运行历史 (1)')).not.toBeInTheDocument()
    expect(screen.getByText('运行历史')).toBeInTheDocument()
    expect(screen.getByText('日期范围无效')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /重置筛选/ })).toHaveLength(2)

    // Zero requests should be triggered for the inverted range
    expect(getHistorySpy).toHaveBeenCalledTimes(callsBeforeInvalid)

    // Fixing end date restores querying and table rows
    fireEvent.change(endInput, { target: { value: '2026-06-22' } })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByText('日期范围无效')).not.toBeInTheDocument()
    await waitFor(() => {
      expect(getHistorySpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          from: localDateStartToIso('2026-06-20'),
          to: localDateExclusiveEndToIso('2026-06-22'),
        }),
      )
    })
    expect(within(await screen.findByRole('table')).getByText('task_valid')).toBeInTheDocument()
    expect(screen.getByText('运行历史 (1)')).toBeInTheDocument()
  })

  it('resets GPU, status, dates, and page to defaults in one click from the filter toolbar', async () => {
    const user = userEvent.setup()
    const items = Array.from({ length: 10 }, (_, i) => makeHistoryItem(`p_${i + 1}`, 'A100'))
    const getHistorySpy = vi.spyOn(api, 'getHistory').mockResolvedValue({
      items,
      total: 20,
    })

    renderHistoryPage()
    const table = await screen.findByRole('table')
    expect(within(table).getByText('task_p_1')).toBeInTheDocument()

    const gpuSelect = screen.getByLabelText('按 GPU 筛选')
    const statusSelect = screen.getByLabelText('按状态筛选')
    const startInput = screen.getByLabelText('起始日期')
    const endInput = screen.getByLabelText('结束日期')

    await user.selectOptions(gpuSelect, 'A100')
    await user.selectOptions(statusSelect, 'succeeded')
    fireEvent.change(startInput, { target: { value: '2026-06-01' } })
    fireEvent.change(endInput, { target: { value: '2026-06-15' } })
    await user.click(screen.getByRole('button', { name: /下一页/ }))

    await waitFor(() => {
      expect(getHistorySpy).toHaveBeenLastCalledWith({
        limit: 10,
        offset: 10,
        gpu: 'A100',
        status: 'succeeded',
        from: localDateStartToIso('2026-06-01'),
        to: localDateExclusiveEndToIso('2026-06-15'),
      })
    })

    const resetBtn = screen.getByRole('button', { name: /重置筛选/ })
    await user.click(resetBtn)

    expect(gpuSelect).toHaveValue('ALL')
    expect(statusSelect).toHaveValue('ALL')
    expect(startInput).toHaveValue('')
    expect(endInput).toHaveValue('')
    expect(screen.queryByRole('button', { name: /重置筛选/ })).not.toBeInTheDocument()

    await waitFor(() => {
      expect(getHistorySpy).toHaveBeenLastCalledWith({
        limit: 10,
        offset: 0,
        gpu: undefined,
        status: undefined,
        from: undefined,
        to: undefined,
      })
    })
  })

  it('renders a 重置筛选 action inside EmptyState only when active filters produce zero rows', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'getHistory').mockImplementation(async (params) => {
      if (params.gpu === 'H100') {
        return { items: [], total: 0 }
      }
      return { items: [makeHistoryItem('full_1', 'L4')], total: 1 }
    })

    renderHistoryPage()
    expect(within(await screen.findByRole('table')).getByText('task_full_1')).toBeInTheDocument()

    await user.selectOptions(screen.getByLabelText('按 GPU 筛选'), 'H100')
    expect(await screen.findByText('没有匹配的历史记录')).toBeInTheDocument()

    // Both filter toolbar and EmptyState render a 重置筛选 button
    const resetButtons = screen.getAllByRole('button', { name: /重置筛选/ })
    expect(resetButtons).toHaveLength(2)

    // Click the EmptyState reset button (second one in DOM)
    await user.click(resetButtons[1])

    expect(within(await screen.findByRole('table')).getByText('task_full_1')).toBeInTheDocument()
    expect(screen.getByLabelText('按 GPU 筛选')).toHaveValue('ALL')
    expect(screen.queryByRole('button', { name: /重置筛选/ })).not.toBeInTheDocument()
  })

  it('renders first-run empty state with a 前往 GPU 调度 CTA when no filters are active', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'getHistory').mockResolvedValue({ items: [], total: 0 })

    renderHistoryPage()
    expect(await screen.findByText('暂无调度历史')).toBeInTheDocument()
    expect(screen.queryByText('没有匹配的历史记录')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /重置筛选/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /导出当前页 CSV/ })).toBeDisabled()

    const goToSchedulerBtn = screen.getByRole('button', { name: '前往 GPU 调度' })
    await user.click(goToSchedulerBtn)
    expect(await screen.findByTestId('scheduler-route')).toBeInTheDocument()
  })
})
