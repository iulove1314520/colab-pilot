import { useCallback, useMemo } from 'react'
import { ArrowRight, TriangleAlert } from 'lucide-react'
import { Link } from 'react-router'
import { MetricChart } from '@/components/charts/MetricChart'
import { CurrentGpuStatusPanel } from '@/components/dashboard/CurrentGpuStatusPanel'
import { DashboardActionStrip } from '@/components/dashboard/DashboardActionStrip'
import { DashboardKpiSection } from '@/components/dashboard/DashboardKpiSection'
import {
  deriveDashboardChartData,
  deriveDashboardViewState,
} from '@/components/dashboard/dashboardMetrics'
import { RecentHistoryContent } from '@/components/dashboard/RecentHistoryContent'
import { Callout } from '@/components/ui/Callout'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import {
  ErrorState,
  PageLoadingSkeleton,
  StaleDataBanner,
} from '@/components/ui/StateViews'
import { useAnalytics, useDashboard, useHistory, useSessions } from '@/hooks'
import { formatApiError, HEALTH_PROVIDER_BADGE } from '@/lib/domainLabels'
import { getVramUsageGb } from '@/lib/telemetry'

const DASHBOARD_CHART_MARGIN = { top: 14, right: 12, left: 4, bottom: 0 }
const DASHBOARD_CHART_Y_AXIS_WIDTH = 'auto' as const

const DASHBOARD_TOOLTIP_FORMATTER = (value: unknown): [string, string] => [
  value != null ? `${Number(value).toFixed(2)} CU` : '不可用',
  '日消费',
]

export function DashboardPage() {
  const {
    data: dashboard,
    isLoading,
    isError,
    error,
    refetch,
    isFetching,
  } = useDashboard()

  const {
    data: sessionsPage,
    isError: sessionsError,
    error: sessionsErr,
    refetch: refetchSessions,
    isFetching: sessionsFetching,
  } = useSessions()

  const {
    data: dayAnalytics,
    isLoading: dayAnalyticsLoading,
    isError: dayAnalyticsError,
    error: dayAnalyticsErr,
    refetch: refetchDayAnalytics,
    isFetching: dayAnalyticsFetching,
  } = useAnalytics({ group_by: 'day', limit: 14 })

  const {
    data: recentHistory,
    isError: historyError,
    error: historyErr,
    refetch: refetchHistory,
    isFetching: historyFetching,
  } = useHistory({ limit: 6, offset: 0 })

  const dayAnalyticsItems = dayAnalytics?.items
  const chartData = useMemo(
    () => deriveDashboardChartData(dayAnalyticsItems),
    [dayAnalyticsItems],
  )

  const handleRetryDayAnalytics = useCallback(() => {
    void refetchDayAnalytics()
  }, [refetchDayAnalytics])

  if (isLoading) return <PageLoadingSkeleton cards={4} />
  if (isError || !dashboard) {
    return (
      <ErrorState
        message={formatApiError(error)}
        onRetry={() => void refetch()}
      />
    )
  }

  const {
    health,
    account,
    task,
    isAccountConnected,
    activeSessions,
    primarySession,
    hasActivePilotSession,
    staleUpdatedAt,
    balanceCu,
    currentRate,
    rateSource,
    estimatedHours,
  } = deriveDashboardViewState(dashboard, sessionsPage?.items)
  const { vramUsedGb, vramTotalGb } = getVramUsageGb(primarySession?.metrics)

  return (
    <div className="space-y-4">
      <StaleDataBanner
        updatedAt={staleUpdatedAt}
        onRefresh={() => void refetch()}
        isFetching={isFetching}
      />

      {/* Provider Mode Warning (per docs/frontend-integration.md) */}
      {health.provider !== 'colab' ? (
        <Callout
          tone="warn"
          icon={<TriangleAlert className="h-3.5 w-3.5" />}
          action={
            <Link to="/settings?tab=system" className="underline hover:opacity-80">
              查看系统状态
            </Link>
          }
          className="px-3.5"
        >
          <span>
            当前后端运行模式为 <strong>{HEALTH_PROVIDER_BADGE[health.provider].label}</strong>
            （版本 {health.version}），此模式下不会分配真实 Google Colab GPU 资源。
          </span>
        </Callout>
      ) : null}

      {/* Context-Aware Onboarding Hero / Quick Action Strip */}
      <DashboardActionStrip
        account={account}
        isAccountConnected={isAccountConnected}
        task={task}
        primarySession={primarySession}
        vramUsedGb={vramUsedGb}
        vramTotalGb={vramTotalGb}
        hasActivePilotSession={hasActivePilotSession}
      />

      {/* Primary KPI Grid */}
      <DashboardKpiSection
        account={account}
        isAccountConnected={isAccountConnected}
        balanceCu={balanceCu}
        currentRate={currentRate}
        rateSource={rateSource}
        estimatedHours={estimatedHours}
        activeSessionCount={activeSessions.length}
        sessionsError={sessionsError}
        sessionsErr={sessionsErr}
        sessionsFetching={sessionsFetching}
        onRetrySessions={() => void refetchSessions()}
      />

      {/* Middle Row: CU Trend + Active GPU Status */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Panel className="lg:col-span-2">
          <PanelHeader
            title="近期算力消费曲线"
            description="按日聚合近期算力消费趋势（未知消费不按 0 累加）"
            action={
              <Link to="/analytics" className="text-xs text-accent-text hover:underline">
                完整分析
              </Link>
            }
          />
          <PanelBody className="pt-3">
            <MetricChart
              variant="line"
              data={chartData}
              xDataKey="label"
              yDataKey="cu"
              heightClass="h-60"
              margin={DASHBOARD_CHART_MARGIN}
              yAxisUnit=" CU"
              yAxisWidth={DASHBOARD_CHART_Y_AXIS_WIDTH}
              tooltipFormatter={DASHBOARD_TOOLTIP_FORMATTER}
              isLoading={dayAnalyticsLoading}
              loadingLabel="正在加载近期算力消费曲线"
              isError={dayAnalyticsError}
              error={dayAnalyticsErr}
              errorTitle="近期算力消费曲线加载失败"
              isFetching={dayAnalyticsFetching}
              onRetry={handleRetryDayAnalytics}
              emptyTitle="暂无算力消费采样"
              emptyDescription="产生运行实例并完成计费采样后，此处将展示消费趋势。"
            />
          </PanelBody>
        </Panel>

        <CurrentGpuStatusPanel
          primarySession={primarySession}
          vramUsedGb={vramUsedGb}
          vramTotalGb={vramTotalGb}
          provider={health.provider}
          isAccountConnected={isAccountConnected}
          sessionsError={sessionsError}
          sessionsErr={sessionsErr}
          sessionsFetching={sessionsFetching}
          onRetrySessions={() => void refetchSessions()}
        />
      </div>

      {/* Recent History */}
      <Panel>
        <PanelHeader
          title="最近运行记录"
          description="最近 6 条调度与实例运行汇总"
          action={
            <Link
              to="/history"
              className="inline-flex items-center gap-1 text-xs text-accent-text hover:underline"
            >
              查看全部
              <ArrowRight className="h-3 w-3" />
            </Link>
          }
        />
        <RecentHistoryContent
          items={recentHistory?.items ?? []}
          isError={historyError}
          error={historyErr}
          isFetching={historyFetching}
          onRetry={() => void refetchHistory()}
        />
      </Panel>
    </div>
  )
}
