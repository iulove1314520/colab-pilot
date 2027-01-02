import * as React from 'react'
import { Clock, X } from 'lucide-react'
import { Link } from 'react-router'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { TASK_STATE_BADGE } from '@/lib/domainLabels'
import { cn, formatCountdown, formatDurationSeconds } from '@/lib/utils'
import type { Session, Task } from '@/types/api'

interface FinishedTaskBannerProps {
  task: Task
  allocatedSession?: Session | null
  claimMinutes?: number
  onOpenDiagnostics: () => void
  onDismiss: () => void
}

function getElapsedSeconds(task: Task): number | null {
  if (!task.finished_at) return null
  const diff = new Date(task.finished_at).getTime() - new Date(task.created_at).getTime()
  return Math.max(0, Math.floor(diff / 1000))
}

function parseDeadlineMs(iso: string | null | undefined): number | null {
  if (!iso) return null
  const ms = new Date(iso).getTime()
  return Number.isNaN(ms) ? null : ms
}

function ReclaimCountdownTag({
  claimBy,
  claimMinutes,
  sessionStatus,
}: {
  claimBy: string | null | undefined
  claimMinutes: number
  sessionStatus: Session['status'] | undefined
}) {
  const claimDeadlineMs =
    sessionStatus === 'unclaimed' ? parseDeadlineMs(claimBy) : null
  const [nowMs, setNowMs] = React.useState(() => Date.now())

  React.useEffect(() => {
    if (claimDeadlineMs === null) return
    const id = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(id)
  }, [claimDeadlineMs])

  if (
    sessionStatus === 'active' ||
    sessionStatus === 'releasing' ||
    sessionStatus === 'released'
  ) {
    return null
  }

  let label: string
  if (claimDeadlineMs !== null) {
    const remainingSeconds = Math.max(0, Math.floor((claimDeadlineMs - nowMs) / 1000))
    label =
      remainingSeconds > 0
        ? `${formatCountdown(remainingSeconds)} 后未接管自动回收`
        : '接管窗口已到期'
  } else {
    label = `未接管将在 ${claimMinutes} 分钟后自动回收`
  }

  return (
    <span
      data-testid="finished-task-reclaim-tag"
      className="mono-num inline-flex items-center gap-1 whitespace-nowrap rounded-xs border border-status-warn/30 bg-status-warn-bg px-2 py-0.5 text-caption font-medium text-status-warn"
    >
      <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  )
}

export function FinishedTaskBanner({
  task,
  allocatedSession = null,
  claimMinutes = 15,
  onOpenDiagnostics,
  onDismiss,
}: FinishedTaskBannerProps) {
  const statusMeta = TASK_STATE_BADGE[task.status]
  const gpuSequence = task.policy.priority.map((c) => c.gpu).join(' → ')
  const elapsedSeconds = getElapsedSeconds(task)
  const isAllocated = task.status === 'succeeded'

  return (
    <div
      role="region"
      aria-label="最近一次调度任务摘要"
      className={cn(
        'flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border px-4 py-2.5 text-xs',
        isAllocated
          ? 'border-accent-border bg-bg-surface shadow-surface'
          : 'border-border-default bg-bg-surface',
      )}
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <span className="font-medium text-text-primary">最近一次调度任务</span>
        <span className="mono-num text-caption text-text-tertiary">{task.id}</span>
        <Badge tone={statusMeta.tone} dot>
          {statusMeta.label}
        </Badge>
        <span className="truncate text-text-secondary">
          顺位：{gpuSequence}
          {elapsedSeconds !== null ? ` · 耗时 ${formatDurationSeconds(elapsedSeconds)}` : ''}
        </span>
        {isAllocated ? (
          <ReclaimCountdownTag
            claimBy={allocatedSession?.claim_by}
            claimMinutes={claimMinutes}
            sessionStatus={allocatedSession?.status}
          />
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {isAllocated ? (
          <>
            <Button asChild variant="primary" size="sm">
              <Link to="/sessions">前往会话接管</Link>
            </Button>
            <Button asChild variant="secondary" size="sm">
              <Link to="/deploy">去部署应用</Link>
            </Button>
          </>
        ) : null}
        <Button
          variant="ghost"
          size="sm"
          className="text-accent-text hover:text-accent-text"
          onClick={onOpenDiagnostics}
        >
          查看日志与尝试记录
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="关闭最近任务横幅"
          onClick={onDismiss}
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
      </div>
    </div>
  )
}
