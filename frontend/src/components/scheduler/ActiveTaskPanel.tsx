import * as React from 'react'
import { Pause, Play, Square } from 'lucide-react'
import { TaskDiagnosticsBody } from '@/components/scheduler/TaskDiagnosticsBody'
import { TaskWaitDeadlineControls } from '@/components/scheduler/TaskWaitDeadlineControls'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { TASK_STATE_BADGE } from '@/lib/domainLabels'
import type { Task, TaskState } from '@/types/api'

const PULSING_TASK_STATES: ReadonlySet<TaskState> = new Set([
  'requesting',
  'waiting',
  'reconciling',
])

interface ActiveTaskPanelProps {
  task: Task
  isTaskInFlight: boolean
  isPausing: boolean
  isResuming: boolean
  isCancelling: boolean
  isAdjustingWait?: boolean
  adjustWaitError?: string | null
  onClearAdjustWaitError?: () => void
  onPause: (id: string) => void
  onResume: (id: string) => void
  onCancel: (id: string, onSuccess: () => void) => void
  onAdjustWait?: (
    id: string,
    value: string,
    timezone?: string,
    onSuccess?: () => void,
  ) => void
}

export function ActiveTaskPanel({
  task,
  isTaskInFlight,
  isPausing,
  isResuming,
  isCancelling,
  isAdjustingWait = false,
  adjustWaitError = null,
  onClearAdjustWaitError,
  onPause,
  onResume,
  onCancel,
  onAdjustWait,
}: ActiveTaskPanelProps) {
  const [cancelConfirmOpen, setCancelConfirmOpen] = React.useState(false)

  return (
    <>
      <Panel className="border-accent-border">
        <PanelHeader
          title={
            <div className="flex flex-wrap items-center gap-2">
              <span>{isTaskInFlight ? '当前调度任务' : '最近一次调度任务'}</span>
              <span className="mono-num text-xs font-normal text-text-tertiary">
                {task.id}
              </span>
              <Badge
                tone={TASK_STATE_BADGE[task.status].tone}
                dot
                pulse={PULSING_TASK_STATES.has(task.status)}
              >
                {TASK_STATE_BADGE[task.status].label}
              </Badge>
            </div>
          }
          description={`顺位：${task.policy.priority.map((c) => c.gpu).join(' -> ')}`}
          action={
            isTaskInFlight ? (
              <div className="flex items-center gap-2">
                {task.status === 'paused' ? (
                  <Button
                    variant="primary"
                    size="sm"
                    loading={isResuming}
                    onClick={() => onResume(task.id)}
                  >
                    <Play className="h-3.5 w-3.5" />
                    恢复
                  </Button>
                ) : (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={task.status === 'reconciling'}
                    loading={isPausing}
                    onClick={() => onPause(task.id)}
                  >
                    <Pause className="h-3.5 w-3.5" />
                    暂停
                  </Button>
                )}
                <Button
                  variant="danger"
                  size="sm"
                  disabled={task.status === 'reconciling'}
                  onClick={() => setCancelConfirmOpen(true)}
                >
                  <Square className="h-3 w-3" />
                  取消
                </Button>
              </div>
            ) : null
          }
        />
        <PanelBody className="space-y-4">
          <TaskWaitDeadlineControls
            taskId={task.id}
            taskStatus={task.status}
            isTaskInFlight={isTaskInFlight}
            isAdjustingWait={isAdjustingWait}
            adjustWaitError={adjustWaitError}
            onClearAdjustWaitError={onClearAdjustWaitError}
            onAdjustWait={onAdjustWait}
          />

          <TaskDiagnosticsBody task={task} isTaskInFlight={isTaskInFlight} />
        </PanelBody>
      </Panel>

      <ConfirmDialog
        open={cancelConfirmOpen}
        onOpenChange={setCancelConfirmOpen}
        title="取消当前 GPU 调度任务"
        description="取消后将停止后续重试；若此时有在途请求，任务可能短时进入状态对账中。"
        confirmLabel="确认取消"
        destructive
        loading={isCancelling}
        onConfirm={() => {
          onCancel(task.id, () => setCancelConfirmOpen(false))
        }}
      />
    </>
  )
}
