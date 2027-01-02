import { Lock, Shield, Terminal } from 'lucide-react'
import { Link } from 'react-router'
import { SessionActionToolbar } from '@/components/sessions/SessionActionToolbar'
import { MetricsStaleBanner } from '@/components/sessions/SessionTelemetryBanners'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { EMPTY_LOGS } from '@/components/ui/logConstants'
import { LogViewer } from '@/components/ui/LogViewer'
import { PercentTelemetryBar, VramTelemetryBar } from '@/components/ui/TelemetryBar'
import { canMutateSession } from '@/hooks'
import {
  formatApiError,
  getMetricsSourceBadge,
  RATE_SOURCE_LABEL,
  SESSION_ACCESS_LABEL,
  SESSION_OWNERSHIP_LABEL,
  SESSION_WATCHDOG_LABEL,
} from '@/lib/domainLabels'
import { getVramUsageGb } from '@/lib/telemetry'
import { formatDateTime, formatRelativeTime } from '@/lib/utils'
import type { HealthProvider, Log, Metrics, Session } from '@/types/api'

interface SessionDetailPanelProps {
  session: Session
  provider: HealthProvider | undefined
  liveMetrics: Metrics | null
  metricsIsFetching: boolean
  metricsIsError: boolean
  onRefreshMetrics: () => void
  isClaiming: boolean
  isExtending: boolean
  onClaim: (id: string) => void
  onExtend: (id: string, minutes: number) => void
  onRequestStop: (session: Session) => void
  onSelectForDeploy: (id: string) => void
  logs: Log[] | undefined
  logsLoading: boolean
  logsError: boolean
  logsErr: unknown
  logsFetching: boolean
  onRetryLogs: () => void
}

function buildSessionDescription(
  session: Session,
  sampledAt: string | null | undefined,
): string {
  const samplePart = sampledAt
    ? ` · 采样时间：${formatDateTime(sampledAt)} (${formatRelativeTime(sampledAt)})`
    : ' · 采样时间：不可用'
  return `守护进程：${SESSION_WATCHDOG_LABEL[session.watchdog]} · 费率来源：${RATE_SOURCE_LABEL[session.rate.source]}${samplePart}`
}

function SessionAccessPanel({
  session,
  isPilotOwned,
  onSelectForDeploy,
}: {
  session: Session
  isPilotOwned: boolean
  onSelectForDeploy: (id: string) => void
}) {
  const isPrivateTunnel = session.access === 'private_tunnel'
  return (
    <Panel className="flex h-full flex-col lg:col-span-4">
      <PanelHeader title="安全访问入口" />
      <PanelBody className="flex flex-1 flex-col justify-between gap-4 text-xs">
        <div className="space-y-3">
          <div className="flex items-center justify-between rounded-md border border-border-subtle px-3 py-2.5">
            <span className="flex items-center gap-2 text-text-secondary">
              <Shield className="h-4 w-4 text-accent-text" />
              访问模式
            </span>
            <Badge tone={isPrivateTunnel ? 'active' : 'neutral'}>
              {SESSION_ACCESS_LABEL[session.access]}
            </Badge>
          </div>
          <p className="rounded-md border border-border-subtle bg-bg-subtle/40 p-3 leading-relaxed text-text-tertiary">
            {isPrivateTunnel
              ? '本实例仅支持由管理员维护的私密隧道端口转发，不暴露公共端口链接。'
              : '当前实例未建立私密访问隧道或不属于 Colab Pilot 托管范围。'}
          </p>
        </div>
        {isPilotOwned ? (
          <div className="border-t border-border-subtle pt-3">
            <Button asChild variant="secondary" size="sm" className="min-h-[36px] w-full sm:min-h-0">
              <Link
                to={`/deploy?session_id=${encodeURIComponent(session.id)}`}
                onClick={() => onSelectForDeploy(session.id)}
              >
                <Terminal className="h-3.5 w-3.5" />
                前往应用部署页
              </Link>
            </Button>
          </div>
        ) : null}
      </PanelBody>
    </Panel>
  )
}

export function SessionDetailPanel({
  session,
  provider,
  liveMetrics,
  metricsIsFetching,
  metricsIsError,
  onRefreshMetrics,
  isClaiming,
  isExtending,
  onClaim,
  onExtend,
  onRequestStop,
  onSelectForDeploy,
  logs,
  logsLoading,
  logsError,
  logsErr,
  logsFetching,
  onRetryLogs,
}: SessionDetailPanelProps) {
  const isPilotOwned = session.ownership === 'pilot'
  const canMutate = canMutateSession(session)
  const metricsSourceInfo = getMetricsSourceBadge(liveMetrics?.source, provider)
  const { vramUsedGb, vramTotalGb } = getVramUsageGb(liveMetrics)

  return (
    <div className="space-y-4">
      {/* Top Tier: 8-col Telemetry + Action Toolbar paired with 4-col Secure Access */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-stretch">
        <Panel className="flex h-full flex-col lg:col-span-8">
          <PanelHeader
            title={
              <div className="flex flex-wrap items-center gap-2">
                <span className="mono-num break-all">{session.id}</span>
                <Badge tone="neutral">
                  {liveMetrics?.gpu_name ?? session.gpu ?? '未知 GPU'}
                </Badge>
                <Badge tone={metricsSourceInfo.tone}>{metricsSourceInfo.label}</Badge>
                {!isPilotOwned ? (
                  <Badge tone="warn">
                    <Lock className="h-3 w-3" />
                    只读（{SESSION_OWNERSHIP_LABEL[session.ownership]}）
                  </Badge>
                ) : null}
              </div>
            }
            description={buildSessionDescription(session, liveMetrics?.sampled_at)}
          />
          <SessionActionToolbar
            session={session}
            canMutate={canMutate}
            isRefreshing={metricsIsFetching}
            isClaiming={isClaiming}
            isExtending={isExtending}
            onRefresh={onRefreshMetrics}
            onClaim={() => onClaim(session.id)}
            onExtend={(minutes) => onExtend(session.id, minutes)}
            onRequestStop={() => onRequestStop(session)}
          />
          <PanelBody className="flex-1 space-y-4">
            <MetricsStaleBanner
              isError={metricsIsError}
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

        <SessionAccessPanel
          session={session}
          isPilotOwned={isPilotOwned}
          onSelectForDeploy={onSelectForDeploy}
        />
      </div>

      {/* Bottom Tier: Full-width Instance Logs */}
      <LogViewer
        logs={logs ?? EMPTY_LOGS}
        title={`实例日志 · ${session.id}`}
        maxHeightClass="max-h-96"
        isLoading={logsLoading}
        isError={logsError}
        errorMessage={formatApiError(logsErr, '无法加载实例日志，请重试')}
        onRetry={onRetryLogs}
        isRetrying={logsFetching}
      />
    </div>
  )
}
