import * as React from 'react'
import {
  Ban,
  Circle,
  CircleCheck,
  CircleMinus,
  CircleX,
  LoaderCircle,
  RefreshCw,
  Square,
  TriangleAlert,
} from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Callout } from '@/components/ui/Callout'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { EMPTY_LOGS } from '@/components/ui/logConstants'
import { LogViewer } from '@/components/ui/LogViewer'
import { EmptyState } from '@/components/ui/StateViews'
import { useDeploymentLogs } from '@/hooks'
import {
  DEPLOY_STATUS_BADGE,
  formatApiError,
  formatErrorCode,
  KIND_LABELS,
  STAGE_LABELS,
  STAGE_STATUS_TEXT,
} from '@/lib/domainLabels'
import { cn, formatDateTime } from '@/lib/utils'
import type { Deployment, Session, Stage } from '@/types/api'

function formatDeploymentError(err: Deployment['error']): string | null {
  return err ? formatErrorCode(err) : null
}

function StageStatusIcon({ status }: { status: Stage['status'] }) {
  if (status === 'succeeded') return <CircleCheck className="h-3.5 w-3.5 text-accent-text" />
  if (status === 'running') return <LoaderCircle className="h-3.5 w-3.5 animate-spin text-accent-text" />
  if (status === 'failed') return <CircleX className="h-3.5 w-3.5 text-status-danger" />
  if (status === 'skipped') return <CircleMinus className="h-3.5 w-3.5 text-text-tertiary" />
  if (status === 'cancelled') return <Ban className="h-3.5 w-3.5 text-status-warn" />
  return <Circle className="h-3.5 w-3.5 text-text-tertiary" />
}

const STAGE_CARD_CLASSES: Record<Stage['status'], string> = {
  running: 'border-accent bg-accent-muted/35',
  succeeded: 'border-border-default bg-bg-subtle/70',
  failed: 'border-status-danger/40 bg-status-danger-bg',
  skipped: 'border-dashed border-border-subtle bg-bg-inset/40 opacity-70',
  cancelled: 'border-border-subtle bg-bg-inset/40 opacity-65',
  pending: 'border-border-subtle bg-bg-inset/40 opacity-65',
}

function DeploymentStageGrid({
  stages,
  deploymentStatus,
}: {
  stages: Stage[]
  deploymentStatus: Deployment['status']
}) {
  if (stages.length === 0) {
    return (
      <div className="rounded-md border border-dashed border-border-default px-3.5 py-3 text-xs text-text-tertiary">
        历史部署快照未包含分阶段数据，以整体状态「
        {DEPLOY_STATUS_BADGE[deploymentStatus].label}」为准。
      </div>
    )
  }
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 2xl:grid-cols-4">
      {stages.map((stage, idx) => (
        <div
          key={stage.name}
          className={cn(
            'min-w-0 rounded-md border px-2.5 py-2 text-xs',
            STAGE_CARD_CLASSES[stage.status],
            stages.length === 7 && idx === 6 && 'col-span-2 sm:col-span-3 2xl:col-span-2',
          )}
        >
          <div className="flex items-center gap-1.5">
            <span className="shrink-0">
              <StageStatusIcon status={stage.status} />
            </span>
            <span className="mono-num shrink-0 text-micro text-text-tertiary">0{idx + 1}</span>
            <span className="truncate font-medium text-text-primary">
              {STAGE_LABELS[stage.name] ?? stage.name}
            </span>
          </div>
          <div className="mt-1 pl-5 text-micro text-text-tertiary">
            {STAGE_STATUS_TEXT[stage.status]}
          </div>
        </div>
      ))}
    </div>
  )
}

interface RedeployTarget {
  targetSession: Session | null
  isRedirecting: boolean
  canRedeploy: boolean
  redirectSession: Session | null
  unavailableReason: string | null
}

const EMPTY_SESSIONS: Session[] = []

function resolveRedeployTarget(
  deployment: Deployment | null,
  isDeploymentActive: boolean,
  activePilotSessions: Session[],
  selectedSession: Session | null,
): RedeployTarget {
  const empty: RedeployTarget = {
    targetSession: null,
    isRedirecting: false,
    canRedeploy: false,
    redirectSession: null,
    unavailableReason: null,
  }
  if (!deployment || isDeploymentActive || deployment.configuration.kind === 'minimax_h3') {
    return empty
  }
  const originalActive =
    activePilotSessions.find(
      (s) => s.id === deployment.session_id && s.status === 'active',
    ) ?? null
  if (originalActive) {
    return {
      ...empty,
      targetSession: originalActive,
      canRedeploy: true,
    }
  }
  if (selectedSession?.status === 'active') {
    const isRedirecting = selectedSession.id !== deployment.session_id
    return {
      ...empty,
      targetSession: selectedSession,
      isRedirecting,
      canRedeploy: true,
      redirectSession: isRedirecting ? selectedSession : null,
    }
  }
  if (selectedSession?.status === 'unclaimed') {
    const prefix =
      selectedSession.id === deployment.session_id
        ? `当前实例 ${selectedSession.id}`
        : `原实例已释放，当前选中实例 ${selectedSession.id}`
    return {
      ...empty,
      unavailableReason: `${prefix} 处于待接管状态，请先在上方配置面板接管实例后再重部署。`,
    }
  }
  return {
    ...empty,
    unavailableReason:
      '原实例已释放且当前无可用的已接管运行实例，请前往「GPU 调度」页面申请并接管新实例后再重部署。',
  }
}

function DeploymentHeaderActions({
  deployment,
  isDeploymentActive,
  canRedeploy,
  isRedeploying,
  redeployTarget,
  onOpenCancel,
  onRedeploy,
}: {
  deployment: Deployment
  isDeploymentActive: boolean
  canRedeploy: boolean
  isRedeploying: boolean
  redeployTarget: RedeployTarget
  onOpenCancel: () => void
  onRedeploy: (id: string, sessionId?: string) => void
}) {
  const targetSessionId = redeployTarget.isRedirecting
    ? redeployTarget.targetSession?.id
    : undefined
  return (
    <div className="flex items-center gap-2">
      {isDeploymentActive ? (
        <Button variant="danger" size="sm" onClick={onOpenCancel}>
          <Square className="h-3 w-3" />
          取消部署
        </Button>
      ) : null}
      <Button
        variant="secondary"
        size="sm"
        disabled={!canRedeploy}
        loading={isRedeploying}
        onClick={() => onRedeploy(deployment.id, targetSessionId)}
      >
        <RefreshCw className="h-3.5 w-3.5" />
        使用同配置重部署
      </Button>
    </div>
  )
}

function formatRedirectLabel(session: Session): string {
  const gpuSuffix = session.gpu ? ` (${session.gpu})` : ''
  return `原实例已释放 · 重部署将切换至 ${session.id}${gpuSuffix}`
}

function DeploymentMetaBanner({
  deployment,
  redirectSession,
  unavailableReason,
}: {
  deployment: Deployment
  redirectSession: Session | null
  unavailableReason: string | null
}) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-subtle bg-bg-subtle/40 px-3.5 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-text-primary">
            {deployment.configuration.name}
          </span>
          <Badge tone="neutral">{KIND_LABELS[deployment.configuration.kind]}</Badge>
          <span className="mono-num text-text-tertiary">
            实例 {deployment.session_id} · {formatDateTime(deployment.created_at)}
          </span>
          {redirectSession ? (
            <Badge tone="warn">{formatRedirectLabel(redirectSession)}</Badge>
          ) : null}
        </div>
        <Badge tone={DEPLOY_STATUS_BADGE[deployment.status].tone} dot>
          {DEPLOY_STATUS_BADGE[deployment.status].label}
        </Badge>
      </div>

      {unavailableReason ? (
        <Callout tone="warn" role="status" icon={<TriangleAlert className="h-3.5 w-3.5" />}>
          <span>{unavailableReason}</span>
        </Callout>
      ) : null}
    </>
  )
}

interface DeploymentProgressPanelProps {
  deployment: Deployment | null
  activePilotSessions?: Session[]
  selectedSession?: Session | null
  isDeploymentActive: boolean
  isCancelling: boolean
  isRedeploying: boolean
  onCancel: (id: string, onSuccess: () => void) => void
  onRedeploy: (id: string, sessionId?: string) => void
}

export function DeploymentProgressPanel({
  deployment,
  activePilotSessions = EMPTY_SESSIONS,
  selectedSession = null,
  isDeploymentActive,
  isCancelling,
  isRedeploying,
  onCancel,
  onRedeploy,
}: DeploymentProgressPanelProps) {
  const [cancelDialogOpen, setCancelDialogOpen] = React.useState(false)

  const {
    data: deployLogsPage,
    isLoading: deployLogsLoading,
    isError: deployLogsError,
    error: deployLogsErr,
    refetch: refetchDeployLogs,
    isFetching: deployLogsFetching,
  } = useDeploymentLogs(deployment?.id, {
    refetchInterval: isDeploymentActive ? undefined : false,
  })

  const redeployTarget = React.useMemo(
    () =>
      resolveRedeployTarget(
        deployment,
        isDeploymentActive,
        activePilotSessions,
        selectedSession,
      ),
    [deployment, isDeploymentActive, activePilotSessions, selectedSession],
  )
  const errorText = deployment ? formatDeploymentError(deployment.error) : null

  return (
    <>
      <Panel className="flex h-full flex-col">
        <PanelHeader
          title="部署分阶段进度与实时日志"
          description="按阶段返回顺序展示；已跳过阶段不视为已执行，取消部署不会停止运行实例"
          action={
            deployment ? (
              <DeploymentHeaderActions
                deployment={deployment}
                isDeploymentActive={isDeploymentActive}
                canRedeploy={redeployTarget.canRedeploy}
                isRedeploying={isRedeploying}
                redeployTarget={redeployTarget}
                onOpenCancel={() => setCancelDialogOpen(true)}
                onRedeploy={onRedeploy}
              />
            ) : null
          }
        />
        <PanelBody className="flex-1">
          {!deployment ? (
            <EmptyState
              title="暂无部署记录"
              description="发起部署后，此处将展示 7 阶段执行快照与实时日志。"
            />
          ) : (
            <div className="space-y-3.5">
              <DeploymentMetaBanner
                deployment={deployment}
                redirectSession={redeployTarget.redirectSession}
                unavailableReason={redeployTarget.unavailableReason}
              />

              <DeploymentStageGrid
                stages={deployment.stages ?? []}
                deploymentStatus={deployment.status}
              />

              {errorText ? <Callout tone="danger">{errorText}</Callout> : null}

              <LogViewer
                logs={deployLogsPage?.items ?? EMPTY_LOGS}
                title={`部署日志 · ${deployment.id}`}
                maxHeightClass="max-h-60"
                isLoading={deployLogsLoading}
                isError={deployLogsError}
                errorMessage={
                  deployLogsError
                    ? formatApiError(deployLogsErr, '无法加载部署日志，请重试')
                    : undefined
                }
                onRetry={() => void refetchDeployLogs()}
                isRetrying={deployLogsFetching}
              />
            </div>
          )}
        </PanelBody>
      </Panel>

      <ConfirmDialog
        open={cancelDialogOpen}
        onOpenChange={setCancelDialogOpen}
        title="取消当前部署任务"
        description="确认后将终止本次部署流程，已执行的阶段不会自动回滚。"
        warningNote="注意：取消部署后，当前关联的 GPU 运行实例仍保持运行状态且继续计费；如需释放 GPU，请前往「运行实例」页面手动停止实例。"
        confirmLabel="确认取消部署"
        destructive
        loading={isCancelling}
        onConfirm={() => {
          if (deployment) {
            onCancel(deployment.id, () => setCancelDialogOpen(false))
          }
        }}
      />
    </>
  )
}
