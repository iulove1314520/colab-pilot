import * as React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/endpoints'
import type { MetricChartDatum, MetricChartProps } from '@/components/charts/MetricChart'
import {
  invalidateAccountState,
  invalidateDeploymentState,
  invalidateSessionState,
  invalidateTaskState,
} from '@/hooks/invalidation'
import type { Bucket, Page } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

const chartTracker: {
  renders: number
  lastData: MetricChartDatum[] | null
} = {
  renders: 0,
  lastData: null,
}

vi.mock('@/components/charts/MetricChart', async () => {
  const actual = await vi.importActual<typeof import('@/components/charts/MetricChart')>(
    '@/components/charts/MetricChart',
  )
  const WrappedChart = React.memo(function InstrumentedMetricChart(props: MetricChartProps) {
    chartTracker.renders += 1
    chartTracker.lastData = props.data
    return <actual.MetricChart {...props} />
  })
  return {
    ...actual,
    MetricChart: WrappedChart,
  }
})

// Import after vi.mock so DashboardPage receives the instrumented MetricChart wrapper
import { DashboardPage } from '@/pages/DashboardPage'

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
          <DashboardPage />
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  }
}

function buildBucket(key: string, measuredCu: number, estimatedCu: number | null = null): Bucket {
  return {
    key,
    requests: 2,
    successes: 2,
    success_ratio: 1,
    average_wait_seconds: 12,
    runtime_seconds: 3600,
    estimated_cu: estimatedCu,
    measured_cu: measuredCu,
  }
}

describe('DashboardPage MetricChart memoization performance', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
    chartTracker.renders = 0
    chartTracker.lastData = null
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('causes 0 redundant MetricChart renders across unrelated live invalidations while analytics stays cached', async () => {
    const realGetDashboard = api.getDashboard.bind(api)
    let dashboardCalls = 0

    vi.spyOn(api, 'getDashboard').mockImplementation(async () => {
      dashboardCalls += 1
      const base = await realGetDashboard()
      return {
        ...base,
        account: base.account
          ? { ...base.account, balance_cu: 100 + dashboardCalls }
          : base.account,
      }
    })
    const analyticsSpy = vi.spyOn(api, 'getAnalytics')

    const { queryClient } = renderDashboard()

    expect(await screen.findByText('近期算力消费曲线')).toBeInTheDocument()
    expect(await screen.findByText('101.00')).toBeInTheDocument()
    await waitFor(() => {
      expect(analyticsSpy).toHaveBeenCalledTimes(1)
      expect(chartTracker.lastData?.length).toBeGreaterThan(0)
    })

    const baselineRenders = chartTracker.renders
    const invalidators: Array<() => Promise<void>> = [
      () => invalidateTaskState(queryClient),
      () => invalidateSessionState(queryClient),
      () => invalidateDeploymentState(queryClient),
      () => invalidateAccountState(queryClient),
    ]

    for (let i = 0; i < invalidators.length; i++) {
      await act(async () => {
        await invalidators[i]()
      })
      const expectedBalance = `${102 + i}.00`
      expect(await screen.findByText(expectedBalance)).toBeInTheDocument()
    }

    expect(analyticsSpy).toHaveBeenCalledTimes(1)
    expect(chartTracker.renders).toBe(baselineRenders)
  })

  it('updates MetricChart when dayAnalytics refetches with new bucket values', async () => {
    const initialPage: Page<Bucket> = {
      items: [buildBucket('2026-04-01', 1.25), buildBucket('2026-04-02', 2.5)],
      total: 2,
    }
    const updatedPage: Page<Bucket> = {
      items: [buildBucket('2026-04-01', 1.25), buildBucket('2026-04-02', 4.75)],
      total: 2,
    }

    const analyticsSpy = vi
      .spyOn(api, 'getAnalytics')
      .mockResolvedValueOnce(initialPage)
      .mockResolvedValueOnce(updatedPage)

    const { queryClient } = renderDashboard()

    expect(await screen.findByText('近期算力消费曲线')).toBeInTheDocument()
    await waitFor(() => {
      expect(chartTracker.lastData).toEqual([
        { label: '04-01', cu: 1.25 },
        { label: '04-02', cu: 2.5 },
      ])
    })

    const baselineRenders = chartTracker.renders

    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ['analytics'] })
    })

    await waitFor(() => {
      expect(analyticsSpy).toHaveBeenCalledTimes(2)
      expect(chartTracker.lastData).toEqual([
        { label: '04-01', cu: 1.25 },
        { label: '04-02', cu: 4.75 },
      ])
    })
    expect(chartTracker.renders).toBeGreaterThan(baselineRenders)
  })

  it('calls refetchDayAnalytics and recovers when the MetricChart retry button is clicked', async () => {
    const user = userEvent.setup()
    const recoveredPage: Page<Bucket> = {
      items: [buildBucket('2026-04-03', 3.4)],
      total: 1,
    }

    const analyticsSpy = vi
      .spyOn(api, 'getAnalytics')
      .mockRejectedValueOnce(new Error('analytics service unavailable'))
      .mockResolvedValueOnce(recoveredPage)

    renderDashboard()

    expect(await screen.findByText('近期算力消费曲线加载失败')).toBeInTheDocument()
    expect(screen.getByText('analytics service unavailable')).toBeInTheDocument()
    expect(analyticsSpy).toHaveBeenCalledTimes(1)

    const retryButton = screen.getByRole('button', { name: /重试/ })
    await user.click(retryButton)

    await waitFor(() => {
      expect(analyticsSpy).toHaveBeenCalledTimes(2)
      expect(screen.queryByText('近期算力消费曲线加载失败')).not.toBeInTheDocument()
    })
    expect(chartTracker.lastData).toEqual([{ label: '04-03', cu: 3.4 }])
  })
})
