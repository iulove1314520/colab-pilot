import { useCallback, useMemo } from 'react'
import {
  Activity,
  ArrowRight,
  Clock,
  Server,
  TriangleAlert,
  Zap,
} from 'lucide-react'
import { Link } from 'react-router'
import { MetricChart } from '@/components/charts/MetricChart'
import { CurrentGpuStatusPanel } from '@/components/dashboard/CurrentGpuStatusPanel'
import { DashboardActionStrip } from '@/components/dashboard/DashboardActionStrip'
import { RecentHistoryContent } from '@/components/dashboard/RecentHistoryContent'
import { Callout } from '@/components/ui/Callout'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { MetricCard } from '@/components/ui/MetricCard'
import {
  ErrorState,
  InlineErrorBanner,
  PageLoadingSkeleton,
  StaleDataBanner,
} from '@/components/ui/StateViews'
import { useAnalytics, useDashboard, useHistory, useSessions } from '@/hooks'
import {
  HEALTH_PROVIDER_BADGE,
  RATE_SOURCE_LABEL,
} from '@/lib/domainLabels'
import { getVramUsageGb } from '@/lib/telemetry'
import {
  formatCuRate,
  formatNumber,
  getErrorMessage,
} from '@/lib/utils'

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
    () =>
      (dayAnalyticsItems ?? []).map((b) => ({
        label: b.key.slice(5),
        cu: b.measured_cu ?? b.estimated_cu,
      })),
    [dayAnalyticsItems],
  )

  const handleRetryDayAnalytics = useCallback(() => {
    void refetchDayAnalytics()
  }, [refetchDayAnalytics])

  if (isLoading) return <PageLoadingSkeleton cards={4} />
  if (isError || !dashboard) {
    return (
      <ErrorState
        message={getErrorMessage(error)}
        onRetry={() => void refetch()}
      />
    )
  }

  const { health, account, task, session } = dashboard
  const isAccountConnected = Boolean(account && account.status === 'connected')
  const activeSessions = (sessionsPage?.items ?? []).filter(
    (s) => s.status === 'active' || s.status === 'unclaimed' || s.status === 'verifying',
  )
  const primarySession = session ?? activeSessions[0] ?? null
  const hasActivePilotSession =
    activeSessions.some(
      (s) => s.ownership === 'pilot' && (s.status === 'active' || s.status === 'unclaimed'),
    ) ||
    Boolean(
      session &&
        session.ownership === 'pilot' &&
        (session.status === 'active' || session.status === 'unclaimed'),
    )

  const balanceCu = account?.balance_cu ?? null
  const currentRate =
    account?.rate.cu_per_hour ?? primarySession?.rate.cu_per_hour ?? null
  const rateSource =
    account?.rate.source !== 'unavailable'
      ? account?.rate.source ?? 'unavailable'
      : primarySession?.rate.source ?? 'unavailable'

  const estimatedHours =
    balanceCu !== null && currentRate !== null && currentRate > 0
      ? balanceCu / currentRate
      : null

  const { vramUsedGb, vramTotalGb } = getVramUsageGb(primarySession?.metrics)

  return (
    <div className="space-y-4">
      <StaleDataBanner
        updatedAt={account?.sampled_at ?? primarySession?.metrics.sampled_at}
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
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricCard
          accent
          label="剩余 CU"
          value={balanceCu !== null ? formatNumber(balanceCu, 2) : '不可用'}
          icon={<Zap className="h-4 w-4 text-accent-text" />}
          subtext={
            isAccountConnected && account ? (
              `账号 ${account.email ?? account.id}`
            ) : (
              <Link
                to="/account"
                className="inline-flex items-center gap-1 text-accent-text hover:underline"
              >
                连接 Google 账号
                <ArrowRight className="h-3 w-3" />
              </Link>
            )
          }
        />
        <MetricCard
          label="当前 CU/h"
          value={currentRate !== null ? formatCuRate(currentRate) : '不可用'}
          icon={<Activity className="h-4 w-4" />}
          subtext={`来源：${RATE_SOURCE_LABEL[rateSource]}`}
        />
        <MetricCard
          label="预计剩余时间"
          value={estimatedHours !== null ? `${formatNumber(estimatedHours, 1)} h` : '--'}
          icon={<Clock className="h-4 w-4" />}
          subtext="按账号当前总消耗速率估算"
        />
        <MetricCard
          label="运行实例数量"
          value={sessionsError ? '不可用' : activeSessions.length}
          icon={<Server className="h-4 w-4" />}
          subtext={
            sessionsError ? (
              <InlineErrorBanner
                title="实例列表加载失败"
                message={getErrorMessage(sessionsErr)}
                onRetry={() => void refetchSessions()}
                isRetrying={sessionsFetching}
                className="mt-1 px-2.5 py-1.5"
              />
            ) : (
              <Link
                to="/sessions"
                className="inline-flex items-center gap-1 text-accent-text hover:underline"
              >
                管理运行实例
                <ArrowRight className="h-3 w-3" />
              </Link>
            )
          }
        />
      </div>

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
