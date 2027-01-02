import * as React from 'react'
import { ArrowRight, Cpu, LinkHorizontal, Pause, Play, Rocket, Square } from 'lucide-react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { PageHeader } from '@/components/layout/PageHeader'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { useCancelTask, usePauseTask, useResumeTask } from '@/hooks'
import { TASK_STATE_BADGE } from '@/lib/domainLabels'
import { formatNumber, getErrorMessage } from '@/lib/utils'
import type { Account, Session, Task, TaskState } from '@/types/api'

const ACTIONABLE_TASK_STATES = new Set<TaskState>([
  'queued',
  'requesting',
  'waiting',
  'paused',
  'reconciling',
])

const DEPLOY_DISABLED_TOOLTIP = '需要先有运行中的托管 GPU 实例才能部署应用'

function isActionableTask(task: Task | null): task is Task {
  return task !== null && ACTIONABLE_TASK_STATES.has(task.status)
}

function DisconnectedHero({ account }: { account: Account | null }) {
  const hasDisconnectedAccount = account !== null && account.status !== 'connected'
  return (
    <section
      aria-label="首次使用引导"
      className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-accent-border bg-accent-muted/35 px-4 py-3.5"
    >
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-accent/15 text-accent-text">
          <LinkHorizontal className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-text-primary">
            {hasDisconnectedAccount
              ? 'Google 账号授权已失效，请重新连接'
              : '连接 Google 账号以开始调度 Colab GPU'}
          </h2>
          <p className="mt-0.5 text-xs text-text-secondary">
            完成 Google OAuth 授权后即可查看算力余额 (CU)、自动申请 GPU 实例并部署应用。
          </p>
        </div>
      </div>
      <Button asChild variant="primary" size="md">
        <Link to="/account">
          {hasDisconnectedAccount ? '重新连接 Google 账号' : '连接 Google 账号'}
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </Button>
    </section>
  )
}

function InlineTaskControls({ task }: { task: Task }) {
  const [cancelConfirmOpen, setCancelConfirmOpen] = React.useState(false)

  const pauseMutation = usePauseTask({
    onSuccess: () => toast.info('已暂停调度任务'),
    onError: (err) => toast.error(getErrorMessage(err) ?? '暂停调度任务失败'),
  })

  const resumeMutation = useResumeTask({
    onSuccess: () => toast.success('已恢复调度任务'),
    onError: (err) => toast.error(getErrorMessage(err) ?? '恢复调度任务失败'),
  })

  const cancelMutation = useCancelTask({
    onSuccess: () => {
      setCancelConfirmOpen(false)
      toast.info('已取消调度任务')
    },
    onError: (err) => toast.error(getErrorMessage(err) ?? '取消调度任务失败'),
  })

  const isBusy =
    pauseMutation.isPending || resumeMutation.isPending || cancelMutation.isPending
  const isReconciling = task.status === 'reconciling'

  return (
    <>
      <div className="flex items-center gap-1.5">
        {task.status === 'paused' ? (
          <Button
            variant="outline"
            size="sm"
            loading={resumeMutation.isPending}
            disabled={isBusy}
            onClick={() => resumeMutation.mutate(task.id)}
          >
            <Play className="h-3 w-3" aria-hidden="true" />
            恢复
          </Button>
        ) : (
          <Button
            variant="outline"
            size="sm"
            loading={pauseMutation.isPending}
            disabled={isBusy || isReconciling}
            onClick={() => pauseMutation.mutate(task.id)}
          >
            <Pause className="h-3 w-3" aria-hidden="true" />
            暂停
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          disabled={isBusy || isReconciling}
          onClick={() => setCancelConfirmOpen(true)}
        >
          <Square className="h-3 w-3" aria-hidden="true" />
          取消
        </Button>
      </div>

      <ConfirmDialog
        open={cancelConfirmOpen}
        onOpenChange={setCancelConfirmOpen}
        title="取消当前 GPU 调度任务"
        description="取消后将停止后续重试；若此时有在途请求，任务可能短时进入状态对账中。"
        confirmLabel="确认取消"
        destructive
        loading={cancelMutation.isPending}
        onConfirm={() => cancelMutation.mutate(task.id)}
      />
    </>
  )
}

function PrimarySessionSummary({
  primarySession,
  vramUsedGb,
  vramTotalGb,
}: {
  primarySession: Session
  vramUsedGb: number | null
  vramTotalGb: number | null
}) {
  return (
    <>
      <span className="hidden text-border-strong sm:inline" aria-hidden="true">
        |
      </span>
      <span className="text-text-secondary">
        当前实例{' '}
        <strong className="font-medium text-text-primary">
          {primarySession.metrics.gpu_name ?? primarySession.gpu ?? '未知 GPU'}
        </strong>
      </span>
      {vramTotalGb !== null ? (
        <span className="mono-num text-text-tertiary">
          显存 {vramUsedGb !== null ? formatNumber(vramUsedGb, 1) : '--'} /{' '}
          {formatNumber(vramTotalGb, 1)} GB
        </span>
      ) : null}
    </>
  )
}

export interface DashboardActionStripProps {
  account: Account | null
  isAccountConnected: boolean
  task: Task | null
  primarySession: Session | null
  vramUsedGb: number | null
  vramTotalGb: number | null
  hasActivePilotSession: boolean
}

export function DashboardActionStrip({
  account,
  isAccountConnected,
  task,
  primarySession,
  vramUsedGb,
  vramTotalGb,
  hasActivePilotSession,
}: DashboardActionStripProps) {
  if (!isAccountConnected) {
    return (
      <div className="space-y-4">
        <PageHeader
          title="概览"
          status={
            <Badge tone="warn" dot>
              未连接账号
            </Badge>
          }
          description="实时监控算力余额、调度状态与运行实例"
        />
        <DisconnectedHero account={account} />
      </div>
    )
  }

  const taskBadge = task
    ? TASK_STATE_BADGE[task.status]
    : { label: '空闲待命', tone: 'neutral' as const }

  const showTaskControls = isActionableTask(task)

  return (
    <div className="space-y-3">
      <PageHeader
        title="概览"
        status={
          <Badge
            tone={taskBadge.tone}
            dot
            pulse={
              task?.status === 'requesting' ||
              task?.status === 'waiting' ||
              task?.status === 'reconciling'
            }
          >
            {taskBadge.label}
          </Badge>
        }
        description="实时监控算力余额、调度状态与运行实例"
        actions={
          <>
            <Button asChild variant="primary" size="md">
              <Link to="/scheduler">
                <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
                快速申请 GPU
              </Link>
            </Button>
            {hasActivePilotSession ? (
              <Button asChild variant="secondary" size="md">
                <Link to="/deploy">
                  <Rocket className="h-3.5 w-3.5" aria-hidden="true" />
                  快速部署应用
                </Link>
              </Button>
            ) : (
              <span title={DEPLOY_DISABLED_TOOLTIP} className="inline-flex">
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  disabled
                  title={DEPLOY_DISABLED_TOOLTIP}
                >
                  <Rocket className="h-3.5 w-3.5" aria-hidden="true" />
                  快速部署应用
                </Button>
              </span>
            )}
          </>
        }
      />

      {showTaskControls || primarySession ? (
        <div className="flex flex-wrap items-center gap-2.5 rounded-lg border border-border-subtle bg-bg-surface px-4 py-2.5 text-xs">
          <span className="text-text-tertiary">运行状态</span>
          {showTaskControls ? <InlineTaskControls task={task} /> : null}
          {primarySession ? (
            <PrimarySessionSummary
              primarySession={primarySession}
              vramUsedGb={vramUsedGb}
              vramTotalGb={vramTotalGb}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
