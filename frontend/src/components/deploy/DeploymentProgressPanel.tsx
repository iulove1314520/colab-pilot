import * as React from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Ban,
  CheckCircle2,
  Circle,
  Loader2,
  MinusCircle,
  RefreshCw,
  Square,
  XCircle,
} from 'lucide-react'
import { api, queryKeys } from '@/api/endpoints'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { LogViewer } from '@/components/ui/LogViewer'
import { EmptyState } from '@/components/ui/StateViews'
import {
  DEPLOY_STATUS_BADGE,
  KIND_LABELS,
  STAGE_LABELS,
  STAGE_STATUS_TEXT,
} from '@/lib/domainLabels'
import { cn, formatDateTime } from '@/lib/utils'
import type { Deployment } from '@/types/api'

function formatDeploymentError(err: Deployment['error']): string | null {
  if (!err) return null
  if (typeof err === 'string') return err
  return `[${err.code}] ${err.message} (${err.request_id})`
}

interface DeploymentProgressPanelProps {
  deployment: Deployment | null
  isDeploymentActive: boolean
  isCancelling: boolean
  isRedeploying: boolean
  onCancel: (id: string, onSuccess: () => void) => void
  onRedeploy: (id: string) => void
}

export function DeploymentProgressPanel({
  deployment,
  isDeploymentActive,
  isCancelling,
  isRedeploying,
  onCancel,
  onRedeploy,
}: DeploymentProgressPanelProps) {
  const [cancelDialogOpen, setCancelDialogOpen] = React.useState(false)

  const { data: deployLogsPage } = useQuery({
    queryKey: queryKeys.deploymentLogs(deployment?.id ?? 'none'),
    queryFn: () => api.getDeploymentLogs(deployment!.id),
    enabled: Boolean(deployment?.id),
    refetchInterval: 4000,
  })

  const stages = deployment?.stages ?? []
  const errorText = deployment ? formatDeploymentError(deployment.error) : null

  return (
    <>
      <Panel>
        <PanelHeader
          title="部署分阶段进度与实时日志"
          description="按 Deployment.stages 返回顺序展示；skipped 不视为已执行，取消部署不会停止运行实例"
          action={
            deployment ? (
              <div className="flex items-center gap-2">
                {isDeploymentActive ? (
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => setCancelDialogOpen(true)}
                  >
                    <Square className="h-3 w-3" />
                    取消部署
                  </Button>
                ) : null}
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={
                    isDeploymentActive ||
                    deployment.configuration.kind === 'minimax_h3'
                  }
                  loading={isRedeploying}
                  onClick={() => onRedeploy(deployment.id)}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  使用同配置重部署
                </Button>
              </div>
            ) : null
          }
        />
        <PanelBody>
          {!deployment ? (
            <EmptyState
              title="暂无部署记录"
              description="发起部署后，此处将展示 7 阶段执行快照与实时日志。"
            />
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-subtle bg-bg-subtle/40 px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-text-primary">
                    {deployment.configuration.name}
                  </span>
                  <Badge tone="neutral">
                    {KIND_LABELS[deployment.configuration.kind]}
                  </Badge>
                  <span className="mono-num text-text-tertiary">
                    实例 {deployment.session_id} · {formatDateTime(deployment.created_at)}
                  </span>
                </div>
                <Badge tone={DEPLOY_STATUS_BADGE[deployment.status].tone} dot>
                  {DEPLOY_STATUS_BADGE[deployment.status].label}
                </Badge>
              </div>

              {stages.length === 0 ? (
                <div className="rounded-md border border-dashed border-border-default px-3.5 py-3 text-xs text-text-tertiary">
                  历史部署快照未包含分阶段数据（stages 为空），以整体状态「
                  {DEPLOY_STATUS_BADGE[deployment.status].label}」为准。
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
                  {stages.map((stage, idx) => (
                    <div
                      key={stage.name}
                      className={cn(
                        'rounded-md border px-2.5 py-2.5 text-xs',
                        stage.status === 'running'
                          ? 'border-accent bg-accent-muted/35'
                          : stage.status === 'succeeded'
                            ? 'border-border-default bg-bg-subtle/70'
                            : stage.status === 'failed'
                              ? 'border-status-danger/40 bg-status-danger-bg'
                              : stage.status === 'skipped'
                                ? 'border-dashed border-border-subtle bg-bg-inset/40 opacity-70'
                                : 'border-border-subtle bg-bg-inset/40 opacity-65',
                      )}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="mono-num text-[10px] text-text-tertiary">
                          0{idx + 1}
                        </span>
                        {stage.status === 'succeeded' ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-accent" />
                        ) : stage.status === 'running' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                        ) : stage.status === 'failed' ? (
                          <XCircle className="h-3.5 w-3.5 text-status-danger" />
                        ) : stage.status === 'skipped' ? (
                          <MinusCircle className="h-3.5 w-3.5 text-text-tertiary" />
                        ) : stage.status === 'cancelled' ? (
                          <Ban className="h-3.5 w-3.5 text-status-warn" />
                        ) : (
                          <Circle className="h-3.5 w-3.5 text-text-tertiary" />
                        )}
                      </div>
                      <div className="mt-1.5 font-medium text-text-primary">
                        {STAGE_LABELS[stage.name] ?? stage.name}
                      </div>
                      <div className="mt-0.5 text-[10px] text-text-tertiary">
                        {STAGE_STATUS_TEXT[stage.status]}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {errorText ? (
                <div className="rounded-md border border-status-danger/30 bg-status-danger-bg px-3 py-2 text-xs text-status-danger">
                  {errorText}
                </div>
              ) : null}

              <LogViewer
                logs={deployLogsPage?.items ?? []}
                title={`部署日志 · ${deployment.id}`}
                maxHeightClass="max-h-56"
              />
            </div>
          )}
        </PanelBody>
      </Panel>

      <ConfirmDialog
        open={cancelDialogOpen}
        onOpenChange={setCancelDialogOpen}
        title="取消当前部署任务"
        description="将调用 POST /api/v1/deployments/{id}/cancel（携带 Idempotency-Key）终止本次部署流程。"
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
