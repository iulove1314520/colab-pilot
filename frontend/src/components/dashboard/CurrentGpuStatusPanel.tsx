import * as React from 'react'
import { CheckCircle2, Clock, Gauge, Lock, Power } from 'lucide-react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { ProgressBar } from '@/components/ui/Progress'
import { EmptyState, InlineErrorBanner } from '@/components/ui/StateViews'
import { useClaimSession, useExtendSession, useStopSession } from '@/hooks'
import {
  getMetricsSourceBadge,
  SESSION_OWNERSHIP_LABEL,
  SESSION_STATE_BADGE,
} from '@/lib/domainLabels'
import { cn, formatCountdown, formatDateTime, formatNumber, getErrorMessage } from '@/lib/utils'
import type { HealthProvider, Session } from '@/types/api'

interface DeadlineInfo {
  kind: 'claim' | 'stop'
  label: string
  seconds: number | null
}

function getDeadlineCountdown(session: Session, nowMs: number): DeadlineInfo {
  const candidates: Array<{ kind: 'claim' | 'stop'; label: string; ms: number }> = []
  if (session.claim_by) {
    candidates.push({
      kind: 'claim',
      label: '接管截止',
      ms: new Date(session.claim_by).getTime(),
    })
  }
  if (session.stop_at) {
    candidates.push({
      kind: 'stop',
      label: '自动停止',
      ms: new Date(session.stop_at).getTime(),
    })
  }
  if (candidates.length === 0) {
    return { kind: 'stop', label: '自动停止', seconds: null }
  }
  candidates.sort((a, b) => a.ms - b.ms)
  const earliest = candidates[0]
  return {
    kind: earliest.kind,
    label: earliest.label,
    seconds: Math.max(0, Math.floor((earliest.ms - nowMs) / 1000)),
  }
}

function canMutateSession(session: Session): boolean {
  return (
    session.ownership === 'pilot' &&
    session.status !== 'releasing' &&
    session.status !== 'released' &&
    session.status !== 'unknown'
  )
}

function SessionDeadlineCallout({
  session,
  deadline,
  isClaiming,
  onClaim,
}: {
  session: Session
  deadline: DeadlineInfo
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
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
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
  const vramPercent =
    vramUsedGb !== null && vramTotalGb ? (vramUsedGb / vramTotalGb) * 100 : 0

  return (
    <div className="space-y-3">
      <div>
        <div className="mb-1.5 flex items-center justify-between text-xs">
          <span className="flex items-center gap-1.5 text-text-secondary">
            <Gauge className="h-3.5 w-3.5 text-text-tertiary" aria-hidden="true" />
            GPU 利用率
          </span>
          <span className="mono-num font-medium text-text-primary">
            {session.metrics.gpu_percent !== null
              ? `${session.metrics.gpu_percent}%`
              : '不可用'}
          </span>
        </div>
        <ProgressBar value={session.metrics.gpu_percent ?? 0} />
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between text-xs">
          <span className="text-text-secondary">显存占用</span>
          <span className="mono-num font-medium text-text-primary">
            {vramUsedGb !== null && vramTotalGb !== null
              ? `${formatNumber(vramUsedGb, 1)} / ${formatNumber(vramTotalGb, 1)} GB`
              : '不可用'}
          </span>
        </div>
        <ProgressBar value={vramPercent} tone="info" />
      </div>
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
  deadline: DeadlineInfo
  isClaiming: boolean
  isExtending: boolean
  onClaim: () => void
  onExtend: () => void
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
        <div className="flex items-center gap-2 border-t border-border-subtle pt-3">
          <Button
            variant="secondary"
            size="sm"
            className="flex-1"
            loading={isExtending}
            onClick={onExtend}
          >
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            延长 60m
          </Button>
          <Button
            variant="danger"
            size="sm"
            className="flex-1"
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
  const [stopTarget, setStopTarget] = React.useState<Session | null>(null)
  const [nowMs, setNowMs] = React.useState(() => Date.now())

  const hasDeadline = Boolean(primarySession?.claim_by || primarySession?.stop_at)

  React.useEffect(() => {
    if (!hasDeadline) return
    const id = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(id)
  }, [hasDeadline])

  const claimMutation = useClaimSession({
    onSuccess: () => toast.success('已确认接管实例，接管倒计时已清除'),
    onError: (err) => toast.error(getErrorMessage(err) ?? '接管失败'),
  })

  const extendMutation = useExtendSession({
    onSuccess: (_, vars) => toast.success(`已延长运行时间 +${vars.minutes} 分钟`),
    onError: (err) => toast.error(getErrorMessage(err) ?? '延长时间失败'),
  })

  const stopMutation = useStopSession({
    onSuccess: () => {
      setStopTarget(null)
      toast.info('实例正在释放中，等待远端确认释放')
    },
    onError: (err) => toast.error(getErrorMessage(err) ?? '停止实例失败'),
  })

  return (
    <>
      <Panel>
        <PanelHeader
          title="当前 GPU 状态"
          description={formatPanelDescription(primarySession, provider)}
          action={
            <Link to="/sessions" className="text-xs text-accent hover:underline">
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
              deadline={getDeadlineCountdown(primarySession, nowMs)}
              isClaiming={claimMutation.isPending}
              isExtending={extendMutation.isPending}
              onClaim={() => claimMutation.mutate(primarySession.id)}
              onExtend={() =>
                extendMutation.mutate({ id: primarySession.id, minutes: 60 })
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

      <ConfirmDialog
        open={Boolean(stopTarget)}
        onOpenChange={(open) => {
          if (!open) setStopTarget(null)
        }}
        title={`停止实例 ${stopTarget?.id ?? ''}`}
        description="停止操作将进入释放中状态，直至后端确认远端 Colab 运行时彻底释放。"
        warningNote="警告：实例本地磁盘（/content）中未保存至 Google Drive 或外部存储的临时数据可能永久丢失。"
        confirmLabel="确认停止实例"
        destructive
        loading={stopMutation.isPending}
        onConfirm={() => {
          if (stopTarget) stopMutation.mutate(stopTarget.id)
        }}
      />
    </>
  )
}
