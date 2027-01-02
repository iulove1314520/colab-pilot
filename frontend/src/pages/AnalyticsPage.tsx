import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ChartColumn, Clock, Cpu, TrendingUp } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { GpuBreakdownPanel } from '@/components/analytics/GpuBreakdownPanel'
import { summarizeGpuBuckets } from '@/components/analytics/gpuBreakdownViewModel'
import { EMPTY_BUCKETS } from '@/components/analytics/heatmapUtils'
import { WeekdayHourHeatmap } from '@/components/analytics/WeekdayHourHeatmap'
import { MetricChart } from '@/components/charts/MetricChart'
import { getBrowserTimezone } from '@/components/scheduler/dailyScheduleUtils'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { MetricCard } from '@/components/ui/MetricCard'
import { Skeleton } from '@/components/ui/Skeleton'
import {
  ErrorState,
  InlineErrorBanner,
  PageLoadingSkeleton,
  StaleDataBanner,
} from '@/components/ui/StateViews'
import { analyticsQueryOptions, useAnalytics } from '@/hooks'
import { formatCu, formatDurationSeconds, formatNumber, getErrorMessage } from '@/lib/utils'

export { WeekdayHourHeatmap }

const FALLBACK_HEATMAP_TIMEZONE = 'Asia/Taipei'

const UNAVAILABLE_KPI_PLACEHOLDER = (
  <span className="text-text-tertiary" aria-label="暂无数据">
    —
  </span>
)

export const DAILY_TOOLTIP_FORMATTER = (v: unknown): [string, string] => [
  v != null ? `${Number(v).toFixed(2)} CU` : '不可用',
  '实测消费',
]

export const MONTHLY_TOOLTIP_FORMATTER = (v: unknown): [string, string] => [
  v != null ? `${Number(v).toFixed(1)} CU` : '不可用',
  '月消费',
]

function KpiGridSkeleton() {
  return (
    <div
      className="grid grid-cols-2 gap-3 lg:grid-cols-4"
      role="status"
      aria-label="正在加载算力汇总指标"
    >
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="rounded-lg border border-border-subtle bg-bg-surface p-4">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="mt-3 h-7 w-28" />
          <Skeleton className="mt-2 h-3 w-24" />
        </div>
      ))}
    </div>
  )
}

function AnalyticsKpiSection({
  summary,
  isLoading,
  isError,
  error,
  isFetching,
  isRefreshing,
  onRetry,
}: {
  summary: ReturnType<typeof summarizeGpuBuckets>
  isLoading: boolean
  isError: boolean
  error: unknown
  isFetching: boolean
  isRefreshing: boolean
  onRetry: () => void
}) {
  if (isLoading) {
    return <KpiGridSkeleton />
  }
  if (isError) {
    return (
      <InlineErrorBanner
        title="算力汇总指标加载失败"
        message={getErrorMessage(error)}
        onRetry={onRetry}
        isRetrying={isFetching}
      />
    )
  }
  return (
    <div
      className={`grid grid-cols-2 gap-3 lg:grid-cols-4 transition-opacity ${
        isRefreshing ? 'opacity-65' : ''
      }`}
    >
      <MetricCard
        accent
        label="已知实测消费"
        value={
          summary.totalMeasuredCu !== null
            ? formatCu(summary.totalMeasuredCu)
            : UNAVAILABLE_KPI_PLACEHOLDER
        }
        icon={<TrendingUp className="h-4 w-4 text-accent-text" />}
        subtext={
          summary.hasUnknownCosts ? '部分型号缺少实测费率，未按 0 计入' : '全部 GPU 实测汇总'
        }
      />
      <MetricCard
        label="累计运行时长"
        value={
          summary.totalRuntimeHours !== null
            ? `${formatNumber(summary.totalRuntimeHours, 1)} h`
            : UNAVAILABLE_KPI_PLACEHOLDER
        }
        icon={<Clock className="h-4 w-4" />}
        subtext="按实际分配硬件统计"
      />
      <MetricCard
        label="综合申请成功率"
        value={
          summary.overallSuccessRate !== null
            ? `${formatNumber(summary.overallSuccessRate, 1)}%`
            : UNAVAILABLE_KPI_PLACEHOLDER
        }
        icon={<Cpu className="h-4 w-4" />}
        subtext={`成功 ${summary.totalSuccesses} / 有效请求 ${summary.totalRequests}`}
      />
      <MetricCard
        label="平均等待时间"
        value={
          summary.weightedAvgWait !== null
            ? formatDurationSeconds(summary.weightedAvgWait)
            : UNAVAILABLE_KPI_PLACEHOLDER
        }
        icon={<ChartColumn className="h-4 w-4" />}
        subtext="仅统计成功分配任务"
      />
    </div>
  )
}

function resolveAnalyticsPageMeta(
  gpuQuery: ReturnType<typeof useAnalytics>,
  dayQuery: ReturnType<typeof useAnalytics>,
  monthQuery: ReturnType<typeof useAnalytics>,
) {
  const latestUpdatedMs = Math.max(
    gpuQuery.dataUpdatedAt,
    dayQuery.dataUpdatedAt,
    monthQuery.dataUpdatedAt,
  )
  return {
    isAllInitialLoading: gpuQuery.isLoading && dayQuery.isLoading && monthQuery.isLoading,
    isAllFailed: gpuQuery.isError && dayQuery.isError && monthQuery.isError,
    analyticsUpdatedAt: latestUpdatedMs > 0 ? new Date(latestUpdatedMs).toISOString() : null,
    isAnyFetching: gpuQuery.isFetching || dayQuery.isFetching || monthQuery.isFetching,
  }
}

export function AnalyticsPage() {
  const queryClient = useQueryClient()
  const heatmapTimezone = React.useMemo(
    () => getBrowserTimezone(FALLBACK_HEATMAP_TIMEZONE),
    [],
  )

  // Prefetch the initial heatmap query in parallel with page-level queries
  // so WeekdayHourHeatmap mounts without an extra request waterfall.
  React.useLayoutEffect(() => {
    void queryClient.prefetchQuery(
      analyticsQueryOptions({
        group_by: 'weekday_hour',
        limit: 168,
        metric: 'attempts',
        timezone: heatmapTimezone,
      }),
    )
  }, [queryClient, heatmapTimezone])

  const gpuQuery = useAnalytics({ group_by: 'gpu' })
  const dayQuery = useAnalytics({ group_by: 'day', limit: 30 })
  const monthQuery = useAnalytics({ group_by: 'month', limit: 12 })

  const gpuBuckets = gpuQuery.data?.items ?? EMPTY_BUCKETS
  const dayBuckets = dayQuery.data?.items ?? EMPTY_BUCKETS
  const monthBuckets = monthQuery.data?.items ?? EMPTY_BUCKETS

  const summary = React.useMemo(() => summarizeGpuBuckets(gpuBuckets), [gpuBuckets])

  const dailyChartData = React.useMemo(
    () =>
      dayBuckets.map((b) => ({
        label: b.key.slice(5),
        cu: b.measured_cu,
      })),
    [dayBuckets],
  )

  const monthlyChartData = React.useMemo(
    () =>
      monthBuckets.map((b) => ({
        month: b.key,
        cu: b.measured_cu,
      })),
    [monthBuckets],
  )

  const refetchGpu = gpuQuery.refetch
  const handleRetryGpu = React.useCallback(() => {
    void refetchGpu()
  }, [refetchGpu])

  const refetchDay = dayQuery.refetch
  const handleRetryDay = React.useCallback(() => {
    void refetchDay()
  }, [refetchDay])

  const refetchMonth = monthQuery.refetch
  const handleRetryMonth = React.useCallback(() => {
    void refetchMonth()
  }, [refetchMonth])

  const handleRetryAll = React.useCallback(() => {
    void refetchGpu()
    void refetchDay()
    void refetchMonth()
  }, [refetchDay, refetchGpu, refetchMonth])

  const isGpuRefreshing = gpuQuery.isPlaceholderData && gpuQuery.isFetching
  const isDayRefreshing = dayQuery.isPlaceholderData && dayQuery.isFetching
  const isMonthRefreshing = monthQuery.isPlaceholderData && monthQuery.isFetching
  const { isAllInitialLoading, isAllFailed, analyticsUpdatedAt, isAnyFetching } =
    resolveAnalyticsPageMeta(gpuQuery, dayQuery, monthQuery)

  return (
    <div className="space-y-4">
      <PageHeader
        title="数据分析"
        description="统计实测算力消费趋势、各型号 GPU 效率与 7×24 申请成功率热力图"
      />

      {isAllInitialLoading ? (
        <PageLoadingSkeleton cards={4} label="正在加载数据分析" />
      ) : isAllFailed ? (
        <ErrorState
          title="数据分析加载失败"
          message={getErrorMessage(gpuQuery.error)}
          onRetry={handleRetryAll}
        />
      ) : (
        <>
          <StaleDataBanner
            updatedAt={analyticsUpdatedAt}
            onRefresh={handleRetryAll}
            isFetching={isAnyFetching}
          />

          <AnalyticsKpiSection
            summary={summary}
            isLoading={gpuQuery.isLoading}
            isError={gpuQuery.isError}
            error={gpuQuery.error}
            isFetching={gpuQuery.isFetching}
            isRefreshing={isGpuRefreshing}
            onRetry={handleRetryGpu}
          />

          {/* Daily & Monthly Charts */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Panel>
              <PanelHeader title="每日 CU 消费趋势 (UTC)" description="按日汇总近期算力消费" />
              <PanelBody>
                <MetricChart
                  variant="line"
                  data={dailyChartData}
                  xDataKey="label"
                  yDataKey="cu"
                  tooltipFormatter={DAILY_TOOLTIP_FORMATTER}
                  isLoading={dayQuery.isLoading}
                  loadingLabel="正在加载每日消费趋势"
                  isRefreshing={isDayRefreshing}
                  isError={dayQuery.isError}
                  error={dayQuery.error}
                  errorTitle="每日消费趋势加载失败"
                  isFetching={dayQuery.isFetching}
                  onRetry={handleRetryDay}
                  emptyTitle="暂无每日消费数据"
                  emptyDescription="产生已完成计费采样的运行记录后，此处将展示每日 CU 消费趋势。"
                />
              </PanelBody>
            </Panel>

            <Panel>
              <PanelHeader title="每月 CU 消费统计 (UTC)" description="按月汇总累计算力消费" />
              <PanelBody>
                <MetricChart
                  variant="bar"
                  data={monthlyChartData}
                  xDataKey="month"
                  yDataKey="cu"
                  tooltipFormatter={MONTHLY_TOOLTIP_FORMATTER}
                  isLoading={monthQuery.isLoading}
                  loadingLabel="正在加载每月消费统计"
                  isRefreshing={isMonthRefreshing}
                  isError={monthQuery.isError}
                  error={monthQuery.error}
                  errorTitle="每月消费统计加载失败"
                  isFetching={monthQuery.isFetching}
                  onRetry={handleRetryMonth}
                  emptyTitle="暂无每月消费数据"
                  emptyDescription="产生已完成计费采样的运行记录后，此处将展示每月 CU 消费统计。"
                />
              </PanelBody>
            </Panel>
          </div>

          {/* GPU Breakdown Table & Mobile Cards */}
          <GpuBreakdownPanel
            gpuBuckets={gpuBuckets}
            totalMeasuredCu={summary.totalMeasuredCu}
            isLoading={gpuQuery.isLoading}
            isError={gpuQuery.isError}
            error={gpuQuery.error}
            isFetching={gpuQuery.isFetching}
            isRefreshing={isGpuRefreshing}
            onRetry={handleRetryGpu}
          />

          {/* 7x24 Local Timezone Attempts Success Rate Heatmap */}
          <WeekdayHourHeatmap heatmapTimezone={heatmapTimezone} />
        </>
      )}
    </div>
  )
}
