import * as React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/endpoints'
import type { MetricChartProps } from '@/components/charts/MetricChart'
import type { Bucket, HistoryItem, Log, Page } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

const capturedMetricChartProps: MetricChartProps[] = []

vi.mock('@/components/charts/MetricChart', async () => {
  const actual = await vi.importActual<typeof import('@/components/charts/MetricChart')>(
    '@/components/charts/MetricChart',
  )
  const CapturingMetricChart = React.memo(function CapturingMetricChart(props: MetricChartProps) {
    capturedMetricChartProps.push(props)
    return <actual.MetricChart {...props} />
  })
  return {
    ...actual,
    MetricChart: CapturingMetricChart,
  }
})

import {
  AnalyticsPage,
  DAILY_TOOLTIP_FORMATTER,
  MONTHLY_TOOLTIP_FORMATTER,
} from '@/pages/AnalyticsPage'
import { DashboardPage } from '@/pages/DashboardPage'
import { HistoryPage } from '@/pages/HistoryPage'

function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function renderWithProviders(ui: React.ReactElement, route: string) {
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

function cloneHistoryItem(
  template: HistoryItem,
  id: string,
  gpu: 'T4' | 'L4' | 'A100' = 'L4',
): HistoryItem {
  return {
    ...template,
    task: {
      ...template.task,
      id: `task_${id}`,
      current_gpu: gpu,
    },
    session: template.session
      ? {
          ...template.session,
          id: `sess_${id}`,
          task_id: `task_${id}`,
          gpu,
        }
      : null,
  }
}

describe('AnalyticsPage panel states & null-cost handling', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
    capturedMetricChartProps.length = 0
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('renders panel-level skeletons independently without full-page blocking when secondary queries are slow', async () => {
    const realGetAnalytics = api.getAnalytics.bind(api)
    const deferredDay = createDeferred<Page<Bucket>>()
    const deferredMonth = createDeferred<Page<Bucket>>()

    vi.spyOn(api, 'getAnalytics').mockImplementation((params) => {
      if (params.group_by === 'day') return deferredDay.promise
      if (params.group_by === 'month') return deferredMonth.promise
      return realGetAnalytics(params)
    })

    renderWithProviders(<AnalyticsPage />, '/analytics')

    // KPIs and GPU table resolve immediately while day/month charts show local skeletons
    expect(await screen.findByText('已知实测消费')).toBeInTheDocument()
    expect(screen.getByText('各 GPU 型号消费占比与调度表现')).toBeInTheDocument()
    expect(screen.getByRole('status', { name: '正在加载每日消费趋势' })).toBeInTheDocument()
    expect(screen.getByRole('status', { name: '正在加载每月消费统计' })).toBeInTheDocument()

    deferredDay.resolve(await realGetAnalytics({ group_by: 'day', limit: 30 }))
    deferredMonth.resolve(await realGetAnalytics({ group_by: 'month', limit: 12 }))

    await waitFor(() => {
      expect(screen.queryByRole('status', { name: '正在加载每日消费趋势' })).not.toBeInTheDocument()
      expect(screen.queryByRole('status', { name: '正在加载每月消费统计' })).not.toBeInTheDocument()
    })
  })

  it('renders EmptyState for empty charts, all-null charts, and empty GPU breakdown without empty thead', async () => {
    const realGetAnalytics = api.getAnalytics.bind(api)
    vi.spyOn(api, 'getAnalytics').mockImplementation((params) => {
      if (params.group_by === 'gpu') {
        return Promise.resolve({ items: [], total: 0 })
      }
      if (params.group_by === 'day') {
        return Promise.resolve({
          items: [
            {
              key: '2026-05-01',
              requests: 2,
              successes: 2,
              success_ratio: 1,
              average_wait_seconds: 12,
              runtime_seconds: 1800,
              estimated_cu: null,
              measured_cu: null,
            },
          ],
          total: 1,
        })
      }
      if (params.group_by === 'month') {
        return Promise.resolve({ items: [], total: 0 })
      }
      return realGetAnalytics(params)
    })

    const { container } = renderWithProviders(<AnalyticsPage />, '/analytics')

    expect(await screen.findByText('暂无每日消费数据')).toBeInTheDocument()
    expect(screen.getByText('暂无每月消费数据')).toBeInTheDocument()
    expect(screen.getByText('暂无 GPU 型号统计')).toBeInTheDocument()
    expect(container.querySelector('table')).not.toBeInTheDocument()
  })

  it('preserves null monthly measured_cu without coercing to 0 and formats null tooltip values as 不可用', async () => {
    const realGetAnalytics = api.getAnalytics.bind(api)
    vi.spyOn(api, 'getAnalytics').mockImplementation((params) => {
      if (params.group_by === 'month') {
        return Promise.resolve({
          items: [
            {
              key: '2026-04',
              requests: 3,
              successes: 3,
              success_ratio: 1,
              average_wait_seconds: 20,
              runtime_seconds: 3600,
              estimated_cu: 2.0,
              measured_cu: null,
            },
            {
              key: '2026-05',
              requests: 4,
              successes: 4,
              success_ratio: 1,
              average_wait_seconds: 18,
              runtime_seconds: 7200,
              estimated_cu: 4.0,
              measured_cu: 3.5,
            },
          ],
          total: 2,
        })
      }
      return realGetAnalytics(params)
    })

    renderWithProviders(<AnalyticsPage />, '/analytics')

    await waitFor(() => {
      const monthlyCalls = capturedMetricChartProps.filter(
        (p) => p.variant === 'bar' && p.data.length === 2,
      )
      expect(monthlyCalls.length).toBeGreaterThan(0)
      const latest = monthlyCalls[monthlyCalls.length - 1]
      expect(latest.data).toEqual([
        { month: '2026-04', cu: null },
        { month: '2026-05', cu: 3.5 },
      ])
    })

    expect(MONTHLY_TOOLTIP_FORMATTER(null)).toEqual(['不可用', '月消费'])
    expect(MONTHLY_TOOLTIP_FORMATTER(undefined)).toEqual(['不可用', '月消费'])
    expect(MONTHLY_TOOLTIP_FORMATTER(3.5)).toEqual(['3.5 CU', '月消费'])
    expect(DAILY_TOOLTIP_FORMATTER(null)).toEqual(['不可用', '实测消费'])
    expect(DAILY_TOOLTIP_FORMATTER(0.06)).toEqual(['0.06 CU', '实测消费'])
  })
})

describe('HistoryPage keepPreviousData transitions & log modal states', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('keeps filter bar mounted on initial load and filter/page transitions with previous rows and refreshing indicator', async () => {
    const user = userEvent.setup()
    const realGetHistory = api.getHistory.bind(api)
    const templateItem = (await realGetHistory({ limit: 1, offset: 0 })).items[0]
    const deferredInitial = createDeferred<Page<HistoryItem>>()
    const deferredA100 = createDeferred<Page<HistoryItem>>()

    vi.spyOn(api, 'getHistory').mockImplementation((params) => {
      if (params.gpu === 'A100') {
        return deferredA100.promise
      }
      return deferredInitial.promise
    })

    renderWithProviders(<HistoryPage />, '/history')

    // Filter bar is mounted immediately during initial load while local table skeleton renders
    const gpuSelect = screen.getByLabelText('按 GPU 筛选')
    expect(gpuSelect).toBeInTheDocument()
    expect(screen.getByLabelText('按状态筛选')).toBeInTheDocument()
    expect(screen.getByRole('status', { name: '正在加载运行历史' })).toBeInTheDocument()

    // Resolve initial page
    deferredInitial.resolve({
      items: [cloneHistoryItem(templateItem, 'initial_1', 'L4')],
      total: 1,
    })

    const table = await screen.findByRole('table')
    expect(within(table).getByText('sess_initial_1')).toBeInTheDocument()
    const exportBtn = screen.getByRole('button', { name: /导出当前页 CSV/ })
    expect(exportBtn).toBeEnabled()

    // Switch filter to A100 while request is in flight
    await user.selectOptions(gpuSelect, 'A100')

    // Filter bar DOM node stays mounted, previous rows stay visible, refreshing indicator appears, CSV export guarded
    expect(screen.getByLabelText('按 GPU 筛选')).toBe(gpuSelect)
    expect(within(table).getByText('sess_initial_1')).toBeInTheDocument()
    expect(screen.getByText('更新中…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /导出当前页 CSV/ })).toBeDisabled()

    // Resolve A100 page
    deferredA100.resolve({
      items: [cloneHistoryItem(templateItem, 'a100_1', 'A100')],
      total: 1,
    })

    expect(await within(table).findByText('sess_a100_1')).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.queryByText('更新中…')).not.toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: /导出当前页 CSV/ })).toBeEnabled()
  })

  it('distinguishes loading, error with retry, and genuinely empty logs in the History log modal', async () => {
    const user = userEvent.setup()
    const realGetHistory = api.getHistory.bind(api)
    const templateItem = (await realGetHistory({ limit: 1, offset: 0 })).items[0]
    const deferredLogs = createDeferred<Page<Log>>()
    let attempt = 0

    vi.spyOn(api, 'getHistory').mockResolvedValue({
      items: [cloneHistoryItem(templateItem, 'log_case', 'L4')],
      total: 1,
    })
    const logsSpy = vi.spyOn(api, 'getSessionLogs').mockImplementation(() => {
      attempt += 1
      if (attempt === 1) return deferredLogs.promise
      return Promise.resolve({ items: [], total: 0 })
    })

    renderWithProviders(<HistoryPage />, '/history')
    const table = await screen.findByRole('table')
    expect(within(table).getByText('sess_log_case')).toBeInTheDocument()

    await user.click(within(table).getByRole('button', { name: /日志/ }))

    // 1. Loading state: skeleton shown, empty log text NOT shown
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('status', { name: '正在加载历史日志' })).toBeInTheDocument()
    expect(within(dialog).queryByText('暂无日志输出')).not.toBeInTheDocument()

    // 2. Error state: InlineErrorBanner shown with retry, empty log text NOT shown
    deferredLogs.reject(new Error('Log storage unavailable'))
    expect(await within(dialog).findByText('历史日志加载失败')).toBeInTheDocument()
    expect(within(dialog).getByText('Log storage unavailable')).toBeInTheDocument()
    expect(within(dialog).queryByText('暂无日志输出')).not.toBeInTheDocument()

    // 3. Retry succeeds with genuine empty list -> LogViewer empty text renders
    await user.click(within(dialog).getByRole('button', { name: /重试/ }))
    expect(await within(dialog).findByText('暂无日志输出')).toBeInTheDocument()
    expect(logsSpy).toHaveBeenCalledTimes(2)
  })
})

describe('DashboardPage CU trend Y-axis configuration', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
    capturedMetricChartProps.length = 0
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('configures non-clipping margins and YAxis width for small decimal CU ticks such as 0.06 CU', async () => {
    const realGetAnalytics = api.getAnalytics.bind(api)
    vi.spyOn(api, 'getAnalytics').mockImplementation((params) => {
      if (params.group_by === 'day') {
        return Promise.resolve({
          items: [
            {
              key: '2026-05-01',
              requests: 1,
              successes: 1,
              success_ratio: 1,
              average_wait_seconds: 10,
              runtime_seconds: 300,
              estimated_cu: 0.06,
              measured_cu: 0.06,
            },
            {
              key: '2026-05-02',
              requests: 1,
              successes: 1,
              success_ratio: 1,
              average_wait_seconds: 12,
              runtime_seconds: 400,
              estimated_cu: 0.08,
              measured_cu: 0.08,
            },
          ],
          total: 2,
        })
      }
      return realGetAnalytics(params)
    })

    renderWithProviders(<DashboardPage />, '/')

    await waitFor(() => {
      const dashCharts = capturedMetricChartProps.filter(
        (p) => p.variant === 'line' && p.yAxisUnit === ' CU' && p.data.length === 2,
      )
      expect(dashCharts.length).toBeGreaterThan(0)
      const latest = dashCharts[dashCharts.length - 1]
      expect(latest.yAxisWidth).toBe('auto')
      expect(latest.margin?.top).toBeGreaterThanOrEqual(12)
      expect(latest.margin?.left).toBeGreaterThanOrEqual(0)
      expect(latest.tooltipFormatter(0.06)).toEqual(['0.06 CU', '日消费'])
      expect(latest.tooltipFormatter(null)).toEqual(['不可用', '日消费'])
    })
  })
})
