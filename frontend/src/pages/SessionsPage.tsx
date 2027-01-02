import * as React from 'react'
import {
  CircleCheck,
  Lock,
  Power,
  RefreshCw,
  Shield,
  Terminal,
  TriangleAlert,
} from 'lucide-react'
import { Link } from 'react-router'
import { SessionExtendControl } from '@/components/sessions/SessionExtendControl'
import { StopSessionConfirmDialog } from '@/components/sessions/StopSessionConfirmDialog'
import {
  canMutateSession,
  getSessionDeadlineCountdown,
  useSessionLifecycleActions,
} from '@/components/sessions/useSessionLifecycleActions'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { EMPTY_LOGS } from '@/components/ui/logConstants'
import { LogViewer } from '@/components/ui/LogViewer'
import { PercentTelemetryBar, VramTelemetryBar } from '@/components/ui/TelemetryBar'
import {
  EmptyState,
  ErrorState,
  PageLoadingSkeleton,
  StaleDataBanner,
} from '@/components/ui/StateViews'
import {
  useHealth,
  useSessionLogs,
  useSessionMetrics,
  useSessions,
} from '@/hooks'
import {
  getMetricsSourceBadge,
  RATE_SOURCE_LABEL,
  SESSION_ACCESS_LABEL,
  SESSION_OWNERSHIP_BADGE,
  SESSION_OWNERSHIP_LABEL,
  SESSION_STATE_BADGE,
  SESSION_WATCHDOG_LABEL,
} from '@/lib/domainLabels'
import { getVramUsageGb } from '@/lib/telemetry'
import {
  cn,
  formatCountdown,
  formatCu,
  formatCuRate,
  formatDateTime,
  formatDurationSeconds,
  formatRelativeTime,
} from '@/lib/utils'
import { useDraftStore } from '@/stores/draftStore'

const METRICS_STALE_SECONDS = 60

function isMetricsStale(sampledAt: string | null | undefined, nowMs: number): boolean {
  if (!sampledAt) return false
  return Math.floor((nowMs - new Date(sampledAt).getTime()) / 1000) > METRICS_STALE_SECONDS
}

interface SessionDeadlineCountdownProps {
  claimBy: string | null
  stopAt: string | null
}

const SessionDeadlineCountdown = React.memo(function SessionDeadlineCountdown({
  claimBy,
  stopAt,
}: SessionDeadlineCountdownProps) {
  const hasDeadline = Boolean(claimBy || stopAt)
  const [nowMs, setNowMs] = React.useState(() => Date.now())

  React.useEffect(() => {
    if (!hasDeadline) return
    const id = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(id)
  }, [hasDeadline])

  const deadline = getSessionDeadlineCountdown(claimBy, stopAt, nowMs)
  return (
    <>
      {deadline.seconds !== null
        ? `${deadline.label} ${formatCountdown(deadline.seconds)}`
        : '--'}
    </>
  )
})

interface MetricsStaleBannerProps {
  isError: boolean
  sampledAt: string | null | undefined
}

const MetricsStaleBanner = React.memo(function MetricsStaleBanner({
  isError,
  sampledAt,
}: MetricsStaleBannerProps) {
  const [nowMs, setNowMs] = React.useState(() => Date.now())

  React.useEffect(() => {
    if (isError || !sampledAt) return
    const id = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(id)
  }, [isError, sampledAt])

  if (!isError && !isMetricsStale(sampledAt, nowMs)) return null

  return (
    <div
      role="status"
      className="flex items-start gap-2 rounded-md border border-status-warn/30 bg-status-warn-bg px-3 py-2 text-xs text-status-warn"
    >
      <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>
        {isError
          ? '监控刷新失败，以下读数为历史快照（已过期，非实时值）。'
          : `以下读数为历史快照（采样时间已超过 ${METRICS_STALE_SECONDS} 秒，非实时值）。`}
      </span>
    </div>
  )
})

export function SessionsPage() {
  const [selectedId, setSelectedId] = React.useState<string | null>(null)
  const setDeploySelection = useDraftStore((s) => s.setDeploySelection)

  const { data: health } = useHealth()

  const {
    data: sessionsPage,
    isLoading,
    isError,
    refetch,
    isFetching,
  } = useSessions()

  const sessions = React.useMemo(() => sessionsPage?.items ?? [], [sessionsPage])

  const activeSession = React.useMemo(() => {
    if (sessions.length === 0) return null
    return sessions.find((s) => s.id === selectedId) ?? sessions[0]
  }, [sessions, selectedId])

  // Poll GET /api/v1/sessions/{id}/metrics every 15s while visible (no WS event for sidecar files)
  const metricsQuery = useSessionMetrics(activeSession?.id)

  const { data: logsPage } = useSessionLogs(activeSession?.id)

  const { claimMutation, extendMutation, stopMutation, stopTarget, setStopTarget } =
    useSessionLifecycleActions()

  if (isLoading) return <PageLoadingSkeleton cards={3} />
  if (isError || !sessionsPage) return <ErrorState onRetry={() => void refetch()} />

  if (sessions.length === 0) {
    return (
      <EmptyState
        title="当前没有运行中的 GPU 实例"
        description="您可以前往 GPU 调度页面申请新实例。"
        action={
          <Button asChild variant="primary">
            <Link to="/scheduler">前往 GPU 调度</Link>
          </Button>
        }
      />
    )
  }

  const isPilotOwned = activeSession?.ownership === 'pilot'
  const canMutate = canMutateSession(activeSession)

  const liveMetrics = metricsQuery.data ?? activeSession?.metrics ?? null
  const metricsSourceInfo = getMetricsSourceBadge(liveMetrics?.source, health?.provider)

  const { vramUsedGb, vramTotalGb } = getVramUsageGb(liveMetrics)

  return (
    <div className="space-y-4">
      <StaleDataBanner
        updatedAt={activeSession?.metrics.sampled_at}
        onRefresh={() => void refetch()}
        isFetching={isFetching}
      />

      {/* Sessions Table / Mobile Cards */}
      <Panel>
        <PanelHeader
          title={`运行实例 (${sessions.length})`}
          description="仅托管实例支持接管、延长与停止；外部及归属未知实例严格只读"
        />

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border-subtle bg-bg-subtle/50 text-caption text-text-tertiary">
              <tr>
                <th className="px-4 py-2.5 font-medium">实例 ID</th>
                <th className="px-4 py-2.5 font-medium">归属</th>
                <th className="px-4 py-2.5 font-medium">GPU</th>
                <th className="px-4 py-2.5 font-medium">状态</th>
                <th className="px-4 py-2.5 font-medium">区域</th>
                <th className="px-4 py-2.5 font-medium text-right">运行时间</th>
                <th className="px-4 py-2.5 font-medium text-right">消耗速率</th>
                <th className="px-4 py-2.5 font-medium text-right">估算消费</th>
                <th className="px-4 py-2.5 font-medium text-right">截止倒计时</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {sessions.map((session) => {
                const isSelected = activeSession?.id === session.id
                return (
                  <tr
                    key={session.id}
                    aria-selected={isSelected}
                    onClick={() => setSelectedId(session.id)}
                    className={cn(
                      'cursor-pointer transition-colors',
                      isSelected ? 'bg-accent-muted/40' : 'hover:bg-bg-subtle/40',
                    )}
                  >
                    <td className="mono-num px-4 py-2.5 font-medium text-text-primary">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          setSelectedId(session.id)
                        }}
                        className="w-full cursor-pointer text-left font-medium text-text-primary hover:underline"
                      >
                        {session.id}
                      </button>
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge tone={SESSION_OWNERSHIP_BADGE[session.ownership].tone}>
                        {SESSION_OWNERSHIP_BADGE[session.ownership].label}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 text-text-secondary">
                      {session.gpu ?? '未知'}
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge tone={SESSION_STATE_BADGE[session.status].tone} dot>
                        {SESSION_STATE_BADGE[session.status].label}
                      </Badge>
                    </td>
                    <td className="mono-num px-4 py-2.5 text-text-tertiary">
                      {session.region ?? '未知'}
                    </td>
                    <td className="mono-num px-4 py-2.5 text-right text-text-secondary">
                      {session.uptime_seconds !== null
                        ? formatDurationSeconds(session.uptime_seconds)
                        : '不可用'}
                    </td>
                    <td className="mono-num px-4 py-2.5 text-right text-text-secondary">
                      {session.rate.cu_per_hour !== null
                        ? `${formatCuRate(session.rate.cu_per_hour)} (${RATE_SOURCE_LABEL[session.rate.source]})`
                        : '不可用'}
                    </td>
                    <td className="mono-num px-4 py-2.5 text-right text-text-primary">
                      {session.estimated_cu !== null
                        ? formatCu(session.estimated_cu)
                        : '不可用'}
                    </td>
                    <td className="mono-num px-4 py-2.5 text-right text-accent-text">
                      <SessionDeadlineCountdown
                        claimBy={session.claim_by}
                        stopAt={session.stop_at}
                      />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {/* Mobile Cards */}
        <div className="divide-y divide-border-subtle md:hidden">
          {sessions.map((session) => {
            const isSelected = activeSession?.id === session.id
            return (
              <button
                key={session.id}
                type="button"
                onClick={() => setSelectedId(session.id)}
                className={cn(
                  'w-full px-4 py-3 text-left text-xs transition-colors',
                  isSelected ? 'bg-accent-muted/35' : 'hover:bg-bg-subtle/40',
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="mono-num min-w-0 truncate font-semibold text-text-primary">
                    {session.id}
                  </span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Badge tone={SESSION_OWNERSHIP_BADGE[session.ownership].tone}>
                      {SESSION_OWNERSHIP_BADGE[session.ownership].label}
                    </Badge>
                    <Badge tone="neutral">{session.gpu ?? '未知'}</Badge>
                  </div>
                </div>
                <div className="mono-num mt-1.5 flex items-center justify-between text-text-secondary">
                  <span>{session.region ?? '未知区域'}</span>
                  <span>
                    {session.rate.cu_per_hour !== null
                      ? formatCuRate(session.rate.cu_per_hour)
                      : '费率不可用'}
                  </span>
                </div>
                <div className="mono-num mt-1 flex items-center justify-between text-caption text-text-tertiary">
                  <span>状态：{SESSION_STATE_BADGE[session.status].label}</span>
                  <span className="text-accent-text">
                    <SessionDeadlineCountdown
                      claimBy={session.claim_by}
                      stopAt={session.stop_at}
                    />
                  </span>
                </div>
              </button>
            )
          })}
        </div>
      </Panel>

      {/* Selected Session Detail */}
      {activeSession ? (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          <div className="space-y-4 xl:col-span-7">
            <Panel>
              <PanelHeader
                title={
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="mono-num break-all">{activeSession.id}</span>
                    <Badge tone="neutral">
                      {liveMetrics?.gpu_name ?? activeSession.gpu ?? '未知 GPU'}
                    </Badge>
                    <Badge tone={metricsSourceInfo.tone}>{metricsSourceInfo.label}</Badge>
                    {!isPilotOwned ? (
                      <Badge tone="warn">
                        <Lock className="h-3 w-3" />
                        只读（{SESSION_OWNERSHIP_LABEL[activeSession.ownership]}）
                      </Badge>
                    ) : null}
                  </div>
                }
                description={`守护进程：${SESSION_WATCHDOG_LABEL[activeSession.watchdog]} · 费率来源：${RATE_SOURCE_LABEL[activeSession.rate.source]}${liveMetrics?.sampled_at ? ` · 采样时间：${formatDateTime(liveMetrics.sampled_at)} (${formatRelativeTime(liveMetrics.sampled_at)})` : ' · 采样时间：不可用'}`}
                action={
                  <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto sm:gap-1.5">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="min-h-[36px] sm:min-h-0"
                      loading={metricsQuery.isFetching}
                      onClick={() => void metricsQuery.refetch()}
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      刷新监控
                    </Button>
                    {isPilotOwned ? (
                      <>
                        {activeSession.status === 'unclaimed' ? (
                          <Button
                            variant="primary"
                            size="sm"
                            className="min-h-[36px] sm:min-h-0"
                            loading={claimMutation.isPending}
                            onClick={() => claimMutation.mutate(activeSession.id)}
                          >
                            <CircleCheck className="h-3.5 w-3.5" />
                            确认接管
                          </Button>
                        ) : null}
                        <SessionExtendControl
                          asFragment
                          buttonClassName="min-h-[36px] sm:min-h-0"
                          disabled={!canMutate}
                          isPending={extendMutation.isPending}
                          onExtend={(minutes) =>
                            extendMutation.mutate({ id: activeSession.id, minutes })
                          }
                        />
                        <Button
                          variant="danger"
                          size="sm"
                          className="min-h-[36px] sm:min-h-0"
                          disabled={!canMutate}
                          onClick={() => setStopTarget(activeSession)}
                        >
                          <Power className="h-3.5 w-3.5" />
                          停止实例
                        </Button>
                      </>
                    ) : null}
                  </div>
                }
              />
              <PanelBody className="space-y-4">
                <MetricsStaleBanner
                  isError={metricsQuery.isError}
                  sampledAt={liveMetrics?.sampled_at}
                />

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <PercentTelemetryBar
                    label="GPU 使用率"
                    percent={liveMetrics?.gpu_percent}
                  />
                  <VramTelemetryBar
                    vramUsedGb={vramUsedGb}
                    vramTotalGb={vramTotalGb}
                  />
                  <PercentTelemetryBar
                    label="CPU 使用率"
                    percent={liveMetrics?.cpu_percent}
                  />
                  <PercentTelemetryBar
                    label="内存占用"
                    percent={liveMetrics?.memory_percent}
                    tone="info"
                  />
                  <PercentTelemetryBar
                    label="磁盘占用"
                    percent={liveMetrics?.disk_percent}
                    className="sm:col-span-2"
                  />
                </div>
              </PanelBody>
            </Panel>

            <LogViewer
              logs={logsPage?.items ?? EMPTY_LOGS}
              title={`实例日志 · ${activeSession.id}`}
              maxHeightClass="max-h-64"
            />
          </div>

          <div className="space-y-4 xl:col-span-5">
            <Panel>
              <PanelHeader title="安全访问入口" />
              <PanelBody className="space-y-3 text-xs">
                <div className="flex items-center justify-between rounded-md border border-border-subtle px-3 py-2.5">
                  <span className="flex items-center gap-2 text-text-secondary">
                    <Shield className="h-4 w-4 text-accent-text" />
                    访问模式
                  </span>
                  <Badge tone={activeSession.access === 'private_tunnel' ? 'active' : 'neutral'}>
                    {SESSION_ACCESS_LABEL[activeSession.access]}
                  </Badge>
                </div>
                <p className="text-text-tertiary leading-relaxed">
                  {activeSession.access === 'private_tunnel'
                    ? '本实例仅支持由管理员维护的私密隧道端口转发，不暴露公共端口链接。'
                    : '当前实例未建立私密访问隧道或不属于 Colab Pilot 托管范围。'}
                </p>
                {isPilotOwned ? (
                  <Button asChild variant="secondary" size="sm">
                    <Link
                      to={`/deploy?session_id=${encodeURIComponent(activeSession.id)}`}
                      onClick={() => setDeploySelection({ sessionId: activeSession.id })}
                    >
                      <Terminal className="h-3.5 w-3.5" />
                      前往应用部署页
                    </Link>
                  </Button>
                ) : null}
              </PanelBody>
            </Panel>
          </div>
        </div>
      ) : null}

      <StopSessionConfirmDialog
        session={stopTarget}
        loading={stopMutation.isPending}
        onClose={() => setStopTarget(null)}
        onConfirm={(sessionId) => stopMutation.mutate(sessionId)}
      />
    </div>
  )
}
