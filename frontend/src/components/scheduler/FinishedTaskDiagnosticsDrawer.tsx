import { TaskDiagnosticsBody } from '@/components/scheduler/TaskDiagnosticsBody'
import { Badge } from '@/components/ui/Badge'
import { Drawer, DrawerContent } from '@/components/ui/Drawer'
import { TASK_STATE_BADGE } from '@/lib/domainLabels'
import type { Task } from '@/types/api'

interface FinishedTaskDiagnosticsDrawerProps {
  task: Task
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function FinishedTaskDiagnosticsDrawer({
  task,
  open,
  onOpenChange,
}: FinishedTaskDiagnosticsDrawerProps) {
  const statusMeta = TASK_STATE_BADGE[task.status]
  const gpuSequence = task.policy.priority.map((c) => c.gpu).join(' → ')

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent
        side="right"
        title="调度任务诊断详情"
        titleExtra={
          <>
            <span className="mono-num text-xs text-text-tertiary">{task.id}</span>
            <Badge tone={statusMeta.tone} dot>
              {statusMeta.label}
            </Badge>
          </>
        }
        description={`顺位：${gpuSequence}`}
        closeLabel="关闭诊断抽屉"
      >
        {open ? <TaskDiagnosticsBody key={task.id} task={task} isTaskInFlight={false} /> : null}
      </DrawerContent>
    </Drawer>
  )
}
