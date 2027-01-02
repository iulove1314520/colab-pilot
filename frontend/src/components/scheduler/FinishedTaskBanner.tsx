import { X } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { TASK_STATE_BADGE } from '@/lib/domainLabels'
import { formatDurationSeconds } from '@/lib/utils'
import type { Task } from '@/types/api'

interface FinishedTaskBannerProps {
  task: Task
  onOpenDiagnostics: () => void
  onDismiss: () => void
}

function getElapsedSeconds(task: Task): number | null {
  if (!task.finished_at) return null
  const diff = new Date(task.finished_at).getTime() - new Date(task.created_at).getTime()
  return Math.max(0, Math.floor(diff / 1000))
}

export function FinishedTaskBanner({
  task,
  onOpenDiagnostics,
  onDismiss,
}: FinishedTaskBannerProps) {
  const statusMeta = TASK_STATE_BADGE[task.status]
  const gpuSequence = task.policy.priority.map((c) => c.gpu).join(' → ')
  const elapsedSeconds = getElapsedSeconds(task)

  return (
    <div
      role="region"
      aria-label="最近一次调度任务摘要"
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-default bg-bg-surface px-4 py-2 text-xs"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="font-medium text-text-primary">最近一次调度任务</span>
        <span className="mono-num text-caption text-text-tertiary">{task.id}</span>
        <Badge tone={statusMeta.tone} dot>
          {statusMeta.label}
        </Badge>
        <span className="truncate text-text-secondary">
          顺位：{gpuSequence}
          {elapsedSeconds !== null ? ` · 耗时 ${formatDurationSeconds(elapsedSeconds)}` : ''}
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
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
