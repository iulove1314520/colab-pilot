import * as React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/endpoints'
import type { MetricChartProps } from '@/components/charts/MetricChart'
import type { Bucket, Page } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

const renderCounters = {
  metricCard: 0,
  dailyChart: 0,
  monthlyChart: 0,
}

vi.mock('@/components/ui/MetricCard', async () => {
  const actual = await vi.importActual<typeof import('@/components/ui/MetricCard')>(
    '@/components/ui/MetricCard',
  )
  return {
    ...actual,
    MetricCard: function InstrumentedMetricCard(
      props: React.ComponentProps<typeof actual.MetricCard>,
    ) {
      renderCounters.metricCard += 1
      return <actual.MetricCard {...props} />
    },
  }
})

vi.mock('@/components/charts/MetricChart', async () => {
  const actual = await vi.importActual<typeof import('@/components/charts/MetricChart')>(
    '@/components/charts/MetricChart',
  )
  const WrappedChart = React.memo(function InstrumentedMetricChart(props: MetricChartProps) {
    if (props.variant === 'line') {
      renderCounters.dailyChart += 1
    } else {
      renderCounters.monthlyChart += 1
    }
    return <actual.MetricChart {...props} />
  })
  return {
    ...actual,
    MetricChart: WrappedChart,
  }
})

// Import after vi.mock so AnalyticsPage receives the instrumented wrappers
import { AnalyticsPage, WeekdayHourHeatmap } from '@/pages/AnalyticsPage'

function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function renderWithProviders(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/analytics']}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('AnalyticsPage performance & state colocation', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
    renderCounters.metricCard = 0
    renderCounters.dailyChart = 0
    renderCounters.monthlyChart = 0
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('causes 0 root commits on AnalyticsPage KPIs and charts across 24 heatmap hovers', async () => {
    renderWithProviders(<AnalyticsPage />)

    // Wait for page and heatmap cells to finish loading
    expect(await screen.findByText('已知实测消费')).toBeInTheDocument()
    const mondayCells = await screen.findAllByRole('button', { name: /^周一 / })
    expect(mondayCells).toHaveLength(24)

    // Snapshot render counts after initial settled render
    const baselineMetricCard = renderCounters.metricCard
    const baselineDailyChart = renderCounters.dailyChart
    const baselineMonthlyChart = renderCounters.monthlyChart

    // Hover all 24 Monday cells
    for (const cell of mondayCells) {
      fireEvent.mouseEnter(cell)
    }

    // Hover bar updated to the last hovered cell (23:00 - 23:59)
    expect(screen.getByText(/23:00 - 23:59/)).toBeInTheDocument()

    // Zero root re-renders on KPIs and both charts
    expect(renderCounters.metricCard).toBe(baselineMetricCard)
    expect(renderCounters.dailyChart).toBe(baselineDailyChart)
    expect(renderCounters.monthlyChart).toBe(baselineMonthlyChart)
  })

  it('causes 0 commits on WeekdayHourHeatmap and its grid when hovering with a selected cell', async () => {
    const user = userEvent.setup()
    let commits = 0
    const onRender: React.ProfilerOnRenderCallback = () => {
      commits += 1
    }

    renderWithProviders(
      <React.Profiler id="WeekdayHourHeatmap" onRender={onRender}>
        <WeekdayHourHeatmap heatmapTimezone="Asia/Taipei" />
      </React.Profiler>,
    )

    const mondayCells = await screen.findAllByRole('button', { name: /^周一 / })
    expect(mondayCells).toHaveLength(24)

    // Click first cell to select it
    await user.click(mondayCells[0])
    expect(mondayCells[0]).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(/00:00 - 00:59/)).toBeInTheDocument()

    // Reset commit counter after selection settles
    commits = 0

    // Hover 5 other cells while cell 0 is selected
    for (let i = 1; i <= 5; i++) {
      fireEvent.mouseEnter(mondayCells[i])
      fireEvent.focus(mondayCells[i])
    }

    // Zero commits on the heatmap component and 168-cell grid
    expect(commits).toBe(0)
    // Hover bar continues displaying the selected cell
    expect(screen.getByText(/00:00 - 00:59/)).toBeInTheDocument()
  })

  it('skips redundant hover updates when hovering the same cell repeatedly without selection', async () => {
    let commits = 0
    const onRender: React.ProfilerOnRenderCallback = () => {
      commits += 1
    }

    renderWithProviders(
      <React.Profiler id="WeekdayHourHeatmap" onRender={onRender}>
        <WeekdayHourHeatmap heatmapTimezone="Asia/Taipei" />
      </React.Profiler>,
    )

    const mondayCells = await screen.findAllByRole('button', { name: /^周一 / })
    commits = 0

    fireEvent.mouseEnter(mondayCells[2])
    expect(commits).toBe(1)

    // Repeated mouseEnter + focus on the same cell should bail out
    fireEvent.mouseEnter(mondayCells[2])
    fireEvent.focus(mondayCells[2])
    expect(commits).toBe(1)
  })

  it('keeps KPIs and charts mounted during heatmap GPU filter changes and clears stale selection', async () => {
    const user = userEvent.setup()
    const realGetAnalytics = api.getAnalytics.bind(api)
    const deferredA100 = createDeferred<Page<Bucket>>()

    vi.spyOn(api, 'getAnalytics').mockImplementation((params) => {
      if (params.group_by === 'weekday_hour' && params.gpu === 'A100') {
        return deferredA100.promise
      }
      return realGetAnalytics(params)
    })

    renderWithProviders(<AnalyticsPage />)

    const kpiHeading = await screen.findByText('已知实测消费')
    const dailyChartHeading = screen.getByText('每日 CU 消费趋势 (UTC)')
    const monthlyChartHeading = screen.getByText('每月 CU 消费统计 (UTC)')
    const mondayCells = await screen.findAllByRole('button', { name: /^周一 / })

    // Select a cell before changing GPU filter
    await user.click(mondayCells[0])
    expect(mondayCells[0]).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /设为每日定时窗口/ })).toBeInTheDocument()

    const baselineMetricCard = renderCounters.metricCard
    const baselineDailyChart = renderCounters.dailyChart
    const baselineMonthlyChart = renderCounters.monthlyChart

    // Change GPU filter to A100 while request is deferred
    const gpuSelect = screen.getByLabelText('热力图 GPU 筛选')
    await user.selectOptions(gpuSelect, 'A100')

    // KPIs, charts, and GPU table stay mounted (same DOM nodes, 0 re-renders)
    expect(screen.getByText('已知实测消费')).toBe(kpiHeading)
    expect(screen.getByText('每日 CU 消费趋势 (UTC)')).toBe(dailyChartHeading)
    expect(screen.getByText('每月 CU 消费统计 (UTC)')).toBe(monthlyChartHeading)
    expect(renderCounters.metricCard).toBe(baselineMetricCard)
    expect(renderCounters.dailyChart).toBe(baselineDailyChart)
    expect(renderCounters.monthlyChart).toBe(baselineMonthlyChart)

    // Previous heatmap grid stays visible with subtle refreshing indicator
    expect(screen.getByText('更新中…')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^周一 / })).toHaveLength(24)

    // Selection and hover state were cleared to prevent scheduling a stale cell
    expect(mondayCells[0]).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByRole('button', { name: /设为每日定时窗口/ })).not.toBeInTheDocument()

    // Resolve the A100 heatmap response
    const a100Data = await realGetAnalytics({
      group_by: 'weekday_hour',
      limit: 168,
      metric: 'attempts',
      gpu: 'A100',
    })
    deferredA100.resolve(a100Data)

    await waitFor(() => {
      expect(screen.queryByText('更新中…')).not.toBeInTheDocument()
    })
    expect(screen.getByText('已知实测消费')).toBe(kpiHeading)
    expect(renderCounters.metricCard).toBe(baselineMetricCard)
    expect(renderCounters.dailyChart).toBe(baselineDailyChart)
    expect(renderCounters.monthlyChart).toBe(baselineMonthlyChart)
  })

  it('renders local heatmap skeleton on initial load without blocking KPIs and charts', async () => {
    const realGetAnalytics = api.getAnalytics.bind(api)
    const deferredInitialHeatmap = createDeferred<Page<Bucket>>()

    vi.spyOn(api, 'getAnalytics').mockImplementation((params) => {
      if (params.group_by === 'weekday_hour') {
        return deferredInitialHeatmap.promise
      }
      return realGetAnalytics(params)
    })

    renderWithProviders(<AnalyticsPage />)

    // KPIs and charts mount immediately without waiting for weekday_hour
    expect(await screen.findByText('已知实测消费')).toBeInTheDocument()
    expect(screen.getByText('每日 CU 消费趋势 (UTC)')).toBeInTheDocument()
    expect(screen.getByText('每月 CU 消费统计 (UTC)')).toBeInTheDocument()

    // Heatmap panel renders its local loading skeleton
    expect(screen.getByRole('status', { name: '正在加载热力图' })).toBeInTheDocument()

    // Resolve initial heatmap query
    const initialData = await realGetAnalytics({
      group_by: 'weekday_hour',
      limit: 168,
      metric: 'attempts',
    })
    deferredInitialHeatmap.resolve(initialData)

    await waitFor(() => {
      expect(screen.queryByRole('status', { name: '正在加载热力图' })).not.toBeInTheDocument()
    })
    expect(screen.getAllByRole('button', { name: /^周一 / })).toHaveLength(24)
  })

  it('renders InlineErrorBanner inside heatmap panel if filtered query fails while placeholder data exists', async () => {
    const user = userEvent.setup()
    const realGetAnalytics = api.getAnalytics.bind(api)

    vi.spyOn(api, 'getAnalytics').mockImplementation((params) => {
      if (params.group_by === 'weekday_hour' && params.gpu === 'H100') {
        return Promise.reject(new Error('H100 heatmap failed'))
      }
      return realGetAnalytics(params)
    })

    renderWithProviders(<AnalyticsPage />)

    const kpiHeading = await screen.findByText('已知实测消费')
    await screen.findAllByRole('button', { name: /^周一 / })

    await user.selectOptions(screen.getByLabelText('热力图 GPU 筛选'), 'H100')

    expect(await screen.findByText('申请成功率热力图加载失败')).toBeInTheDocument()
    expect(screen.getByText('H100 heatmap failed')).toBeInTheDocument()
    // Rest of the page stays mounted
    expect(screen.getByText('已知实测消费')).toBe(kpiHeading)
    expect(screen.getByText('每日 CU 消费趋势 (UTC)')).toBeInTheDocument()
  })
})
