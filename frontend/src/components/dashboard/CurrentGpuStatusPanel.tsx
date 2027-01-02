import * as React from 'react'
import { CircleCheck, Clock, Gauge, Lock, Power } from 'lucide-react'
import { Link } from 'react-router'
import { SessionExtendControl } from '@/components/sessions/SessionExtendControl'
import { StopSessionConfirmDialog } from '@/components/sessions/StopSessionConfirmDialog'
import {
  canMutateSession,
  getSessionDeadlineCountdown,
  useSessionLifecycleActions,
  type SessionDeadlineInfo,
} from '@/components/sessions/useSessionLifecycleActions'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { PercentTelemetryBar, VramTelemetryBar } from '@/components/ui/TelemetryBar'
import { EmptyState, InlineErrorBanner } from '@/components/ui/StateViews'
import {
  getMetricsSourceBadge,
  SESSION_OWNERSHIP_LABEL,
  SESSION_STATE_BADGE,
} from '@/lib/domainLabels'
import { cn, formatCountdown, formatDateTime, formatNumber, getErrorMessage } from '@/lib/utils'
import type { HealthProvider, Session } from '@/types/api'

function SessionDeadlineCallout({
  session,
  deadline,
  isClaiming,
  onClaim,
}: {
  session: Session
  deadline: SessionDeadlineInfo
  isClaiming: boolean
  onClaim: () => void
}) {
  const isUnclaimed = session.status === 'unclaimed'
  const isUrgent = isUnclaimed || deadline.kind === 'claim'

  if (!isUnclaimed && deadline.seconds === null) {
    return null
  }

  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs',
        isUrgent
          ? 'border-status-warn/30 bg-status-warn-bg text-status-warn'
          : 'border-border-subtle bg-bg-subtle/50 text-text-secondary',
      )}
    >
      <div className="mono-num flex items-center gap-1.5 font-medium">
        <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>
          {deadline.seconds !== null
            ? `${deadline.label} ${formatCountdown(deadline.seconds)}`
            : '待确认接管'}
        </span>
      </div>
      {isUnclaimed ? (
        <Button variant="primary" size="sm" loading={isClaiming} onClick={onClaim}>
          <CircleCheck className="h-3.5 w-3.5" aria-hidden="true" />
          确认接管
        </Button>
      ) : null}
    </div>
  )
}

function SessionMetricsBars({
  session,
  vramUsedGb,
  vramTotalGb,
}: {
  session: Session
  vramUsedGb: number | null
  vramTotalGb: number | null
}) {
  return (
    <div className="space-y-3">
      <PercentTelemetryBar
        label="GPU 利用率"
        icon={<Gauge className="h-3.5 w-3.5 text-text-tertiary" aria-hidden="true" />}
        percent={session.metrics.gpu_percent}
        headerSpacingClass="mb-1.5"
      />
      <VramTelemetryBar
        vramUsedGb={vramUsedGb}
        vramTotalGb={vramTotalGb}
        headerSpacingClass="mb-1.5"
      />
    </div>
  )
}

function formatPanelDescription(
  primarySession: Session | null,
  provider: HealthProvider,
): string {
  if (!primarySession) return '主运行实例硬件快照'
  const sourceLabel = getMetricsSourceBadge(primarySession.metrics.source, provider).label
  const timestamp = primarySession.metrics.sampled_at
    ? ` · ${formatDateTime(primarySession.metrics.sampled_at)}`
    : ''
  return `来源：${sourceLabel}${timestamp}`
}

export interface CurrentGpuStatusPanelProps {
  primarySession: Session | null
  vramUsedGb: number | null
  vramTotalGb: number | null
  provider: HealthProvider
  isAccountConnected: boolean
  sessionsError: boolean
  sessionsErr: unknown
  sessionsFetching: boolean
  onRetrySessions: () => void
}

function ActiveSessionBody({
  session,
  vramUsedGb,
  vramTotalGb,
  deadline,
  isClaiming,
  isExtending,
  onClaim,
  onExtend,
  onRequestStop,
}: {
  session: Session
  vramUsedGb: number | null
  vramTotalGb: number | null
  deadline: SessionDeadlineInfo
  isClaiming: boolean
  isExtending: boolean
  onClaim: () => void
  onExtend: (minutes: number) => void
  onRequestStop: () => void
}) {
  const isPilotOwned = session.ownership === 'pilot'
  const canMutate = canMutateSession(session)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-subtle bg-bg-subtle/60 px-3 py-2.5">
        <div>
          <div className="text-sm font-semibold text-text-primary">
            {session.metrics.gpu_name ?? session.gpu ?? '未知型号'}
          </div>
          <div className="mono-num mt-0.5 text-xs text-text-tertiary">
            {vramTotalGb !== null
              ? `${formatNumber(vramTotalGb, 1)} GB VRAM`
              : '显存信息不可用'}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {!isPilotOwned ? (
            <Badge tone="warn">
              <Lock className="h-3 w-3" aria-hidden="true" />
              只读（{SESSION_OWNERSHIP_LABEL[session.ownership]}）
            </Badge>
          ) : null}
          <Badge tone={SESSION_STATE_BADGE[session.status].tone} dot>
            {SESSION_STATE_BADGE[session.status].label}
          </Badge>
        </div>
      </div>

      {canMutate ? (
        <SessionDeadlineCallout
          session={session}
          deadline={deadline}
          isClaiming={isClaiming}
          onClaim={onClaim}
        />
      ) : null}

      <SessionMetricsBars
        session={session}
        vramUsedGb={vramUsedGb}
        vramTotalGb={vramTotalGb}
      />

      {canMutate ? (
        <div className="space-y-2 border-t border-border-subtle pt-3">
          <SessionExtendControl
            isPending={isExtending}
            onExtend={onExtend}
          />
          <Button
            variant="danger"
            size="sm"
            className="w-full"
            onClick={onRequestStop}
          >
            <Power className="h-3.5 w-3.5" aria-hidden="true" />
            停止实例
          </Button>
        </div>
      ) : null}
    </div>
  )
}

function EmptyGpuBody({
  isAccountConnected,
  sessionsError,
  sessionsErr,
  sessionsFetching,
  onRetrySessions,
}: {
  isAccountConnected: boolean
  sessionsError: boolean
  sessionsErr: unknown
  sessionsFetching: boolean
  onRetrySessions: () => void
}) {
  if (sessionsError) {
    return (
      <InlineErrorBanner
        title="实例状态加载失败"
        message={getErrorMessage(sessionsErr)}
        onRetry={onRetrySessions}
        isRetrying={sessionsFetching}
      />
    )
  }

  if (!isAccountConnected) {
    return (
      <EmptyState
        title="尚未连接 Google 账号"
        description="请先在账号管理中完成 Google OAuth 授权，再申请 Colab GPU 实例。"
        action={
          <Button asChild variant="primary" size="sm">
            <Link to="/account">连接 Google 账号</Link>
          </Button>
        }
      />
    )
  }

  return (
    <EmptyState
      title="暂无运行中的 GPU"
      description="前往 GPU 调度页面申请新实例，或从部署模板启动。"
      action={
        <Button asChild variant="primary" size="sm">
          <Link to="/scheduler">立即申请</Link>
        </Button>
      }
    />
  )
}

export function CurrentGpuStatusPanel({
  primarySession,
  vramUsedGb,
  vramTotalGb,
  provider,
  isAccountConnected,
  sessionsError,
  sessionsErr,
  sessionsFetching,
  onRetrySessions,
}: CurrentGpuStatusPanelProps) {
  const [nowMs, setNowMs] = React.useState(() => Date.now())

  const hasDeadline = Boolean(primarySession?.claim_by || primarySession?.stop_at)

  React.useEffect(() => {
    if (!hasDeadline) return
    const id = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(id)
  }, [hasDeadline])

  const { claimMutation, extendMutation, stopMutation, stopTarget, setStopTarget } =
    useSessionLifecycleActions()

  return (
    <>
      <Panel>
        <PanelHeader
          title="当前 GPU 状态"
          description={formatPanelDescription(primarySession, provider)}
          action={
            <Link to="/sessions" className="text-xs text-accent-text hover:underline">
              详情
            </Link>
          }
        />
        <PanelBody>
          {primarySession ? (
            <ActiveSessionBody
              session={primarySession}
              vramUsedGb={vramUsedGb}
              vramTotalGb={vramTotalGb}
              deadline={getSessionDeadlineCountdown(
                primarySession.claim_by,
                primarySession.stop_at,
                nowMs,
              )}
              isClaiming={claimMutation.isPending}
              isExtending={extendMutation.isPending}
              onClaim={() => claimMutation.mutate(primarySession.id)}
              onExtend={(minutes) =>
                extendMutation.mutate({ id: primarySession.id, minutes })
              }
              onRequestStop={() => setStopTarget(primarySession)}
            />
          ) : (
            <EmptyGpuBody
              isAccountConnected={isAccountConnected}
              sessionsError={sessionsError}
              sessionsErr={sessionsErr}
              sessionsFetching={sessionsFetching}
              onRetrySessions={onRetrySessions}
            />
          )}
        </PanelBody>
      </Panel>

      <StopSessionConfirmDialog
        session={stopTarget}
        loading={stopMutation.isPending}
        onClose={() => setStopTarget(null)}
        onConfirm={(sessionId) => stopMutation.mutate(sessionId)}
      />
    </>
  )
}
